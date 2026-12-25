import type {
  IceCandidateInitPayload,
  PeerRole,
  ServerIceCandidatePayload,
  ServerOfferAnswerPayload,
  SessionDescriptionPayload,
} from "../signaling/types";
import {
  CHAT_DATA_CHANNEL_LABEL,
  createOutgoingChatMessage,
  parseDataChannelPayload,
  type ChatMessage,
  type DataChannelWirePayload,
} from "./chat";
import { buildIceServerConfig } from "./iceConfig";
import {
  MediaAccessError,
  applyAudioOutputDevice,
  categorizeMediaError,
  requestMicrophoneStream,
  stopMediaStream,
  supportsSetSinkId,
} from "./media";
import type {
  AudioSinkElement,
  ConnectionSnapshot,
  EncryptionState,
  MediaDevicesLike,
  PeerConnectionFactory,
  SessionInit,
  SinkIdResult,
  WebRTCAudioEngineOptions,
  WebRTCEngineCallbacks,
  WebRTCEngineError,
  WebRTCSignalingBridge,
} from "./types";

const DEFAULT_MAX_QUEUED_ICE_CANDIDATES = 200;

function toSessionDescriptionInit(
  payload: SessionDescriptionPayload,
): RTCSessionDescriptionInit {
  return payload.sdp !== undefined
    ? { type: payload.type, sdp: payload.sdp }
    : { type: payload.type };
}

function toIceCandidateInit(
  payload: IceCandidateInitPayload,
): RTCIceCandidateInit {
  const init: RTCIceCandidateInit = {};
  if (payload.candidate !== undefined) {
    init.candidate = payload.candidate;
  }
  if (payload.sdpMid !== undefined) {
    init.sdpMid = payload.sdpMid;
  }
  if (payload.sdpMLineIndex !== undefined) {
    init.sdpMLineIndex = payload.sdpMLineIndex;
  }
  if (payload.usernameFragment !== undefined) {
    init.usernameFragment = payload.usernameFragment;
  }
  return init;
}

function toIceCandidatePayload(
  candidate: RTCIceCandidate,
): IceCandidateInitPayload {
  if (typeof candidate.toJSON === "function") {
    const json = candidate.toJSON();
    return {
      candidate: json.candidate,
      sdpMid: json.sdpMid,
      sdpMLineIndex: json.sdpMLineIndex,
      usernameFragment: json.usernameFragment,
    };
  }

  return {
    candidate: candidate.candidate,
    sdpMid: candidate.sdpMid,
    sdpMLineIndex: candidate.sdpMLineIndex,
    usernameFragment: candidate.usernameFragment,
  };
}

function getDtlsTransport(pc: RTCPeerConnection): RTCDtlsTransport | null {
  try {
    const senders = typeof pc.getSenders === "function" ? pc.getSenders() : [];
    for (const sender of senders) {
      if (sender.transport) {
        return sender.transport;
      }
    }
  } catch {
    // Some implementations may throw if called during close.
  }
  return null;
}

function computeEncryptionState(
  pc: RTCPeerConnection | null,
): EncryptionState {
  if (!pc) return "inactive";

  const transport = getDtlsTransport(pc);
  if (transport) {
    switch (transport.state) {
      case "connected":
        return "encrypted";
      case "new":
      case "connecting":
        return "negotiating";
      case "failed":
      case "closed":
        return "unavailable";
    }
  }

  // Fallback for browsers/environments that do not expose RTCDtlsTransport:
  // standard WebRTC mandates DTLS-SRTP once peer connection is connected.
  switch (pc.connectionState) {
    case "connected":
      return "encrypted";
    case "new":
    case "connecting":
      return "negotiating";
    case "disconnected":
    case "failed":
    case "closed":
      return "unavailable";
  }
}

/**
 * Manages a single 1-to-1 WebRTC audio call lifecycle using modern
 * Promise-based WebRTC APIs, Perfect Negotiation glare handling,
 * ordered ICE candidate queueing, and leak-free teardown.
 */
export class WebRTCAudioEngine {
  private readonly signaling: WebRTCSignalingBridge;
  private readonly callbacks: WebRTCEngineCallbacks;
  private readonly rtcConfig: RTCConfiguration;
  private readonly mediaDevices: MediaDevicesLike | undefined;
  private readonly createPeerConnection: PeerConnectionFactory;
  private readonly createMediaStream: () => MediaStream;
  private readonly maxQueuedIceCandidates: number;

  private pc: RTCPeerConnection | null = null;
  private dtlsTransport: RTCDtlsTransport | null = null;
  private dataChannel: RTCDataChannel | null = null;
  private localStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
  private audioElement: AudioSinkElement | null = null;

  private roomId: string | null = null;
  private role: PeerRole = "responder";
  private polite = true;
  private sessionToken = 0;

  // Perfect Negotiation flags
  private makingOffer = false;
  private ignoreOffer = false;
  private isSettingRemoteAnswerPending = false;
  private hasRemoteDescription = false;

  // ICE candidates buffered before remoteDescription is set
  private pendingIceCandidates: IceCandidateInitPayload[] = [];

  // User-facing audio control state
  private isMicMuted = false;
  private isSpeakerMuted = false;
  private audioOutputDeviceId: string | null = null;
  private isDisposed = false;

  // Listener cleanup callbacks for the active RTCPeerConnection, DTLS & DataChannel
  private removePcListeners: Array<() => void> = [];
  private removeDcListeners: Array<() => void> = [];
  private removeDtlsListener: (() => void) | null = null;

  constructor(options: WebRTCAudioEngineOptions) {
    this.signaling = options.signaling;
    this.callbacks = options.callbacks ?? {};
    this.rtcConfig = options.rtcConfig ?? buildIceServerConfig();
    this.mediaDevices = options.mediaDevices;
    this.createPeerConnection =
      options.createPeerConnection ?? ((cfg) => new RTCPeerConnection(cfg));
    this.createMediaStream =
      options.createMediaStream ?? (() => new MediaStream());
    this.maxQueuedIceCandidates =
      options.maxQueuedIceCandidates ?? DEFAULT_MAX_QUEUED_ICE_CANDIDATES;
  }

  getSnapshot(): ConnectionSnapshot {
    const pc = this.pc;
    const hasLocalTrack =
      this.localStream?.getAudioTracks().some((t) => t.readyState !== "ended") ??
      false;
    const hasRemoteTrack =
      this.remoteStream
        ?.getAudioTracks()
        .some((t) => t.readyState !== "ended") ?? false;

    return {
      connectionState: pc?.connectionState ?? "closed",
      iceConnectionState: pc?.iceConnectionState ?? "closed",
      iceGatheringState: pc?.iceGatheringState ?? "complete",
      signalingState: pc?.signalingState ?? "closed",
      encryptionState: computeEncryptionState(pc),
      isMicMuted: this.isMicMuted,
      isSpeakerMuted: this.isSpeakerMuted,
      audioOutputDeviceId: this.audioOutputDeviceId,
      hasLocalTrack,
      hasRemoteTrack,
      isDataChannelOpen: this.dataChannel?.readyState === "open",
      isDisposed: this.isDisposed,
    };
  }

  getLocalStream(): MediaStream | null {
    return this.localStream;
  }

  getRemoteStream(): MediaStream | null {
    return this.remoteStream;
  }

  getRoomId(): string | null {
    return this.roomId;
  }

  canSelectAudioOutput(): boolean {
    return supportsSetSinkId(this.audioElement);
  }

  /**
   * Starts a new 1-to-1 WebRTC audio session for the matched room.
   * Automatically tears down any previous session first so partner switches
   * never leak tracks or listeners.
   */
  async startSession(init: SessionInit): Promise<boolean> {
    if (this.isDisposed) {
      return false;
    }

    const preserveExistingLocal =
      init.localStream !== undefined && init.localStream === this.localStream;
    this.teardown({ stopLocalStream: !preserveExistingLocal });
    const token = this.sessionToken;

    if (init.audioElement !== undefined) {
      this.audioElement = init.audioElement ?? null;
    }

    this.roomId = init.roomId;
    this.role = init.role;
    this.polite = init.polite;

    let stream: MediaStream;
    try {
      stream =
        init.localStream ?? (await requestMicrophoneStream(this.mediaDevices));
    } catch (error) {
      if (token !== this.sessionToken || this.isDisposed) {
        return false;
      }
      const mediaError =
        error instanceof MediaAccessError
          ? error.categorized
          : categorizeMediaError(error);
      this.teardown();
      this.emitError({
        code: "MEDIA_ERROR",
        message: mediaError.message,
        mediaError,
        cause: error,
      });
      return false;
    }

    if (token !== this.sessionToken || this.isDisposed) {
      stopMediaStream(stream);
      return false;
    }

    this.localStream = stream;
    for (const track of stream.getAudioTracks()) {
      track.enabled = !this.isMicMuted;
    }

    const pc = this.createPeerConnection(this.rtcConfig);
    this.pc = pc;
    this.attachPeerConnectionListeners(pc, token);

    const audioTracks = stream.getAudioTracks();
    for (const track of audioTracks) {
      pc.addTrack(track, stream);
    }

    this.syncDtlsTransportListener(pc);
    this.emitStateChange();

    // Deterministic start: initiator creates the DataChannel BEFORE creating
    // the initial offer so SCTP is negotiated in the first SDP handshake.
    if (this.role === "initiator") {
      if (typeof pc.createDataChannel === "function") {
        const dc = pc.createDataChannel(CHAT_DATA_CHANNEL_LABEL, {
          ordered: true,
        });
        this.attachDataChannel(dc, token);
      }
      await this.createAndSendOffer(pc, token, false);
    }

    return token === this.sessionToken && !this.isDisposed;
  }

  /**
   * Handles an incoming SDP offer from the signaling server with
   * Perfect Negotiation glare resolution.
   */
  async handleOffer(payload: ServerOfferAnswerPayload): Promise<void> {
    if (
      this.isDisposed ||
      !this.pc ||
      !this.roomId ||
      payload.roomId !== this.roomId
    ) {
      return;
    }

    const pc = this.pc;
    const token = this.sessionToken;

    try {
      const readyForOffer =
        !this.makingOffer &&
        (pc.signalingState === "stable" || this.isSettingRemoteAnswerPending);
      const offerCollision = !readyForOffer;

      this.ignoreOffer = !this.polite && offerCollision;
      if (this.ignoreOffer) {
        return;
      }

      if (offerCollision && pc.signalingState === "have-local-offer") {
        await pc.setLocalDescription({ type: "rollback" });
        if (token !== this.sessionToken || this.isDisposed) return;
      }

      await pc.setRemoteDescription(toSessionDescriptionInit(payload.sdp));
      if (token !== this.sessionToken || this.isDisposed) return;

      this.hasRemoteDescription = true;
      await this.flushPendingIceCandidates(pc, token);
      if (token !== this.sessionToken || this.isDisposed) return;

      const answer = await pc.createAnswer();
      if (token !== this.sessionToken || this.isDisposed) return;

      await pc.setLocalDescription(answer);
      if (token !== this.sessionToken || this.isDisposed) return;

      this.syncDtlsTransportListener(pc);
      this.signaling.sendAnswer({
        roomId: this.roomId,
        sdp: {
          type: "answer",
          sdp: pc.localDescription?.sdp ?? answer.sdp,
        },
      });
      this.emitStateChange();
    } catch (error) {
      if (token !== this.sessionToken || this.isDisposed) return;
      this.emitError({
        code: "ANSWER_ERROR",
        message: "Failed to process incoming WebRTC offer.",
        cause: error,
      });
    }
  }

  /**
   * Handles an incoming SDP answer from the signaling server.
   */
  async handleAnswer(payload: ServerOfferAnswerPayload): Promise<void> {
    if (
      this.isDisposed ||
      !this.pc ||
      !this.roomId ||
      payload.roomId !== this.roomId
    ) {
      return;
    }

    const pc = this.pc;
    const token = this.sessionToken;

    if (pc.signalingState !== "have-local-offer") {
      return;
    }

    this.isSettingRemoteAnswerPending = true;
    try {
      await pc.setRemoteDescription(toSessionDescriptionInit(payload.sdp));
      if (token !== this.sessionToken || this.isDisposed) return;

      this.hasRemoteDescription = true;
      this.ignoreOffer = false;
      await this.flushPendingIceCandidates(pc, token);
      if (token !== this.sessionToken || this.isDisposed) return;

      this.syncDtlsTransportListener(pc);
      this.emitStateChange();
    } catch (error) {
      if (token !== this.sessionToken || this.isDisposed) return;
      this.emitError({
        code: "ANSWER_ERROR",
        message: "Failed to apply remote WebRTC answer.",
        cause: error,
      });
    } finally {
      if (token === this.sessionToken) {
        this.isSettingRemoteAnswerPending = false;
      }
    }
  }

  /**
   * Handles an incoming ICE candidate. Candidates arriving before
   * `remoteDescription` is set are queued and flushed reliably in order.
   */
  async handleIceCandidate(payload: ServerIceCandidatePayload): Promise<void> {
    if (
      this.isDisposed ||
      !this.pc ||
      !this.roomId ||
      payload.roomId !== this.roomId
    ) {
      return;
    }

    if (this.ignoreOffer) {
      return;
    }

    const pc = this.pc;
    const token = this.sessionToken;

    if (!this.hasRemoteDescription && !pc.remoteDescription) {
      if (this.pendingIceCandidates.length < this.maxQueuedIceCandidates) {
        this.pendingIceCandidates.push(payload.candidate);
      }
      return;
    }

    try {
      await pc.addIceCandidate(toIceCandidateInit(payload.candidate));
    } catch (error) {
      if (token !== this.sessionToken || this.isDisposed || this.ignoreOffer) {
        return;
      }
      this.emitError({
        code: "ICE_ERROR",
        message: "Failed to add remote ICE candidate.",
        cause: error,
      });
    }
  }

  /**
   * Triggers an ICE restart offer on the active peer connection so Step 3
   * can recover from temporary network drops without tearing down the call.
   */
  async restartIce(): Promise<void> {
    if (this.isDisposed || !this.pc || !this.roomId) {
      return;
    }
    await this.createAndSendOffer(this.pc, this.sessionToken, true);
  }

  /**
   * Mutes or unmutes the local microphone by toggling track `enabled`
   * without renegotiating or dropping the peer connection.
   */
  setMicMuted(muted: boolean): boolean {
    this.isMicMuted = muted;

    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        track.enabled = !muted;
      }
    }

    this.emitStateChange();
    return this.isMicMuted;
  }

  toggleMicMute(): boolean {
    return this.setMicMuted(!this.isMicMuted);
  }

  /**
   * Mutes or unmutes remote speaker playback on the attached audio element.
   */
  setSpeakerMuted(muted: boolean): boolean {
    this.isSpeakerMuted = muted;

    if (this.audioElement) {
      this.audioElement.muted = muted;
    }

    this.emitStateChange();
    return this.isSpeakerMuted;
  }

  toggleSpeakerMute(): boolean {
    return this.setSpeakerMuted(!this.isSpeakerMuted);
  }

  /**
   * Attaches (or detaches) the HTMLAudioElement used to play remote audio.
   */
  attachAudioElement(element: AudioSinkElement | null): void {
    if (this.audioElement && this.audioElement !== element) {
      this.audioElement.srcObject = null;
    }

    this.audioElement = element;
    if (!element) {
      return;
    }

    element.muted = this.isSpeakerMuted;
    element.srcObject = this.remoteStream;

    if (this.remoteStream) {
      this.attemptPlayback(element, this.sessionToken);
    }
  }

  /**
   * Switches the audio output device via `setSinkId` when supported by
   * the current browser/element.
   */
  async setAudioOutputDevice(deviceId: string): Promise<SinkIdResult> {
    const result = await applyAudioOutputDevice(this.audioElement, deviceId);

    if (result.applied) {
      this.audioOutputDeviceId = result.deviceId;
      this.emitStateChange();
    } else if (result.error) {
      this.emitError({
        code: "AUDIO_OUTPUT_ERROR",
        message: result.error,
      });
    }

    return result;
  }

  /**
   * Sends a direct P2P chat message over the encrypted RTCDataChannel.
   * Returns the normalized outgoing message, or `null` if the channel is not
   * open or the text is empty.
   */
  sendChatMessage(rawText: string): ChatMessage | null {
    if (this.isDisposed || this.dataChannel?.readyState !== "open") {
      return null;
    }

    const outgoing = createOutgoingChatMessage(rawText);
    if (!outgoing) {
      return null;
    }

    try {
      this.dataChannel.send(JSON.stringify(outgoing.wire));
      return outgoing.message;
    } catch {
      return null;
    }
  }

  /**
   * Sends an ephemeral typing indicator over the RTCDataChannel.
   */
  sendTypingStatus(isTyping: boolean): void {
    if (this.isDisposed || this.dataChannel?.readyState !== "open") {
      return;
    }

    const wire: DataChannelWirePayload = { type: "typing", isTyping };
    try {
      this.dataChannel.send(JSON.stringify(wire));
    } catch {
      // Typing status is best-effort and must never interrupt the call.
    }
  }

  /**
   * Thoroughly cleans up the current call session: removes all listeners,
   * clears queued ICE candidates, closes RTCPeerConnection, detaches remote
   * media from the audio element, and stops remote tracks.
   * Stops local mic tracks by default; callers performing an immediate
   * partner switch may pass `{ stopLocalStream: false }` to keep the
   * user's active microphone stream warm across the transition.
   */
  teardown(options: { stopLocalStream?: boolean } = {}): void {
    const stopLocalStream = options.stopLocalStream ?? true;

    this.sessionToken += 1;
    this.roomId = null;
    this.makingOffer = false;
    this.ignoreOffer = false;
    this.isSettingRemoteAnswerPending = false;
    this.hasRemoteDescription = false;
    this.pendingIceCandidates = [];

    this.detachDataChannel();
    this.detachDtlsTransportListener();
    this.detachPeerConnectionListeners();

    if (this.pc) {
      const pc = this.pc;
      this.pc = null;
      try {
        pc.close();
      } catch {
        // Closing an already closed peer connection must never throw.
      }
    }

    const hadRemoteStream = this.remoteStream !== null;
    if (this.remoteStream) {
      stopMediaStream(this.remoteStream);
      this.remoteStream = null;
    }

    if (this.audioElement) {
      this.audioElement.srcObject = null;
    }

    if (stopLocalStream && this.localStream) {
      stopMediaStream(this.localStream);
      this.localStream = null;
    }

    if (hadRemoteStream) {
      this.callbacks.onRemoteStream?.(null);
    }

    this.emitStateChange();
  }

  /**
   * Permanently tears down and marks this engine instance unusable.
   */
  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.teardown();
    this.audioElement = null;
  }

  private async createAndSendOffer(
    pc: RTCPeerConnection,
    token: number,
    iceRestart: boolean,
  ): Promise<void> {
    if (this.makingOffer || !this.roomId || this.isDisposed) {
      return;
    }

    this.makingOffer = true;
    try {
      const offer = await pc.createOffer(
        iceRestart ? { iceRestart: true } : undefined,
      );
      if (token !== this.sessionToken || this.isDisposed) return;

      await pc.setLocalDescription(offer);
      if (token !== this.sessionToken || this.isDisposed) return;

      this.syncDtlsTransportListener(pc);
      this.signaling.sendOffer({
        roomId: this.roomId,
        sdp: {
          type: "offer",
          sdp: pc.localDescription?.sdp ?? offer.sdp,
        },
      });
      this.emitStateChange();
    } catch (error) {
      if (token !== this.sessionToken || this.isDisposed) return;
      this.emitError({
        code: "OFFER_ERROR",
        message: "Failed to create or send WebRTC offer.",
        cause: error,
      });
    } finally {
      if (token === this.sessionToken) {
        this.makingOffer = false;
      }
    }
  }

  private async flushPendingIceCandidates(
    pc: RTCPeerConnection,
    token: number,
  ): Promise<void> {
    if (this.pendingIceCandidates.length === 0) {
      return;
    }

    const queued = this.pendingIceCandidates;
    this.pendingIceCandidates = [];

    for (const candidate of queued) {
      if (token !== this.sessionToken || this.isDisposed) {
        return;
      }
      try {
        await pc.addIceCandidate(toIceCandidateInit(candidate));
      } catch (error) {
        if (token !== this.sessionToken || this.isDisposed) {
          return;
        }
        this.emitError({
          code: "ICE_ERROR",
          message: "Failed to apply queued ICE candidate.",
          cause: error,
        });
      }
    }
  }

  private attachPeerConnectionListeners(
    pc: RTCPeerConnection,
    token: number,
  ): void {
    const isStale = () => token !== this.sessionToken || this.isDisposed;

    const onIceCandidate = (event: RTCPeerConnectionIceEvent): void => {
      if (isStale() || !this.roomId || !event.candidate) return;
      this.signaling.sendIceCandidate({
        roomId: this.roomId,
        candidate: toIceCandidatePayload(event.candidate),
      });
    };

    const onTrack = (event: RTCTrackEvent): void => {
      if (isStale()) return;

      const stream = event.streams[0];
      if (stream) {
        this.remoteStream = stream;
      } else {
        if (!this.remoteStream) {
          this.remoteStream = this.createMediaStream();
        }
        if (!this.remoteStream.getTracks().includes(event.track)) {
          this.remoteStream.addTrack(event.track);
        }
      }

      if (this.audioElement) {
        this.audioElement.muted = this.isSpeakerMuted;
        this.audioElement.srcObject = this.remoteStream;
        this.attemptPlayback(this.audioElement, token);
      }

      this.syncDtlsTransportListener(pc);
      this.callbacks.onRemoteStream?.(this.remoteStream);
      this.emitStateChange();
    };

    const onNegotiationNeeded = (): void => {
      // Initial negotiation is driven explicitly by the initiator in startSession.
      // Subsequent renegotiations (when a remote description already exists)
      // flow through Perfect Negotiation glare handling.
      if (isStale() || !this.hasRemoteDescription) return;
      void this.createAndSendOffer(pc, token, false);
    };

    const onConnectionStateChange = (): void => {
      if (isStale()) return;
      this.syncDtlsTransportListener(pc);
      this.emitStateChange();

      if (pc.connectionState === "failed") {
        this.emitError({
          code: "PEER_CONNECTION_ERROR",
          message: "Peer-to-peer audio connection failed.",
        });
      }
    };

    const onIceConnectionStateChange = (): void => {
      if (isStale()) return;
      this.syncDtlsTransportListener(pc);
      this.emitStateChange();
    };

    const onIceGatheringStateChange = (): void => {
      if (isStale()) return;
      this.emitStateChange();
    };

    const onSignalingStateChange = (): void => {
      if (isStale()) return;
      this.emitStateChange();
    };

    const onDataChannel = (event: RTCDataChannelEvent): void => {
      if (isStale()) return;
      if (event.channel && event.channel.label === CHAT_DATA_CHANNEL_LABEL) {
        this.attachDataChannel(event.channel, token);
      }
    };

    pc.addEventListener("icecandidate", onIceCandidate);
    pc.addEventListener("track", onTrack);
    pc.addEventListener("negotiationneeded", onNegotiationNeeded);
    pc.addEventListener("connectionstatechange", onConnectionStateChange);
    pc.addEventListener("iceconnectionstatechange", onIceConnectionStateChange);
    pc.addEventListener("icegatheringstatechange", onIceGatheringStateChange);
    pc.addEventListener("signalingstatechange", onSignalingStateChange);
    pc.addEventListener("datachannel", onDataChannel);

    this.removePcListeners = [
      () => pc.removeEventListener("icecandidate", onIceCandidate),
      () => pc.removeEventListener("track", onTrack),
      () => pc.removeEventListener("negotiationneeded", onNegotiationNeeded),
      () => pc.removeEventListener("connectionstatechange", onConnectionStateChange),
      () =>
        pc.removeEventListener(
          "iceconnectionstatechange",
          onIceConnectionStateChange,
        ),
      () =>
        pc.removeEventListener(
          "icegatheringstatechange",
          onIceGatheringStateChange,
        ),
      () => pc.removeEventListener("signalingstatechange", onSignalingStateChange),
      () => pc.removeEventListener("datachannel", onDataChannel),
    ];
  }

  private attachDataChannel(channel: RTCDataChannel, token: number): void {
    this.detachDataChannel();
    this.dataChannel = channel;

    const isStale = () => token !== this.sessionToken || this.isDisposed;

    const onOpen = (): void => {
      if (isStale()) return;
      this.emitStateChange();
    };

    const onClose = (): void => {
      if (isStale()) return;
      this.callbacks.onPartnerTyping?.(false);
      this.emitStateChange();
    };

    const onMessage = (event: MessageEvent): void => {
      if (isStale()) return;
      const payload = parseDataChannelPayload(event.data);
      if (!payload) return;

      if (payload.type === "typing") {
        this.callbacks.onPartnerTyping?.(payload.isTyping);
        return;
      }

      this.callbacks.onPartnerTyping?.(false);
      this.callbacks.onChatMessage?.({
        id: payload.id,
        sender: "partner",
        text: payload.text,
        sentAt: payload.sentAt,
      });
    };

    channel.addEventListener("open", onOpen);
    channel.addEventListener("close", onClose);
    channel.addEventListener("error", onClose);
    channel.addEventListener("message", onMessage);

    this.removeDcListeners = [
      () => channel.removeEventListener("open", onOpen),
      () => channel.removeEventListener("close", onClose),
      () => channel.removeEventListener("error", onClose),
      () => channel.removeEventListener("message", onMessage),
    ];
  }

  private detachDataChannel(): void {
    for (const remove of this.removeDcListeners) {
      remove();
    }
    this.removeDcListeners = [];

    if (this.dataChannel) {
      const channel = this.dataChannel;
      this.dataChannel = null;
      try {
        channel.close();
      } catch {
        // Closing an already closed DataChannel must never throw.
      }
    }
  }

  private detachPeerConnectionListeners(): void {
    for (const remove of this.removePcListeners) {
      remove();
    }
    this.removePcListeners = [];
  }

  private syncDtlsTransportListener(pc: RTCPeerConnection): void {
    const transport = getDtlsTransport(pc);
    if (transport === this.dtlsTransport) {
      return;
    }

    this.detachDtlsTransportListener();
    if (!transport) {
      return;
    }

    this.dtlsTransport = transport;
    const onDtlsStateChange = (): void => {
      if (this.isDisposed) return;
      this.emitStateChange();
    };

    transport.addEventListener("statechange", onDtlsStateChange);
    this.removeDtlsListener = () => {
      transport.removeEventListener("statechange", onDtlsStateChange);
    };
  }

  private attemptPlayback(element: AudioSinkElement, token: number): void {
    if (typeof element.play !== "function") {
      return;
    }

    void element.play().then(
      () => {
        if (token !== this.sessionToken || this.isDisposed) return;
        this.callbacks.onAutoplayBlocked?.(false);
      },
      () => {
        if (token !== this.sessionToken || this.isDisposed) return;
        this.callbacks.onAutoplayBlocked?.(true);
      },
    );
  }

  private detachDtlsTransportListener(): void {
    this.removeDtlsListener?.();
    this.removeDtlsListener = null;
    this.dtlsTransport = null;
  }

  private emitStateChange(): void {
    this.callbacks.onStateChange?.(this.getSnapshot());
  }

  private emitError(error: WebRTCEngineError): void {
    this.callbacks.onError?.(error);
  }
}
