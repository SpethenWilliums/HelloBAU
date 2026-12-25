import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  ClientIceCandidatePayload,
  ClientOfferAnswerPayload,
} from "../src/lib/signaling/types.js";
import {
  AUDIO_CONSTRAINTS,
  DEFAULT_STUN_SERVERS,
  GOOGLE_FALLBACK_STUN_URLS,
  MAX_CHAT_MESSAGE_LENGTH,
  MediaAccessError,
  WebRTCAudioEngine,
  applyAudioOutputDevice,
  buildIceServerConfig,
  categorizeMediaError,
  listAudioOutputDevices,
  parseDataChannelPayload,
  requestMicrophoneStream,
  supportsSetSinkId,
  type AudioSinkElement,
  type ChatMessage,
  type ConnectionSnapshot,
  type MediaDevicesLike,
  type WebRTCEngineError,
} from "../src/lib/webrtc/index.js";

class FakeTrack {
  readonly kind = "audio";
  enabled = true;
  readyState: "live" | "ended" = "live";
  stopCalls = 0;

  stop(): void {
    this.stopCalls += 1;
    this.readyState = "ended";
  }
}

class FakeMediaStream {
  private readonly tracks: FakeTrack[];

  constructor(tracks: FakeTrack[] = []) {
    this.tracks = [...tracks];
  }

  getTracks(): FakeTrack[] {
    return [...this.tracks];
  }

  getAudioTracks(): FakeTrack[] {
    return this.tracks.filter((t) => t.kind === "audio");
  }

  addTrack(track: FakeTrack): void {
    if (!this.tracks.includes(track)) {
      this.tracks.push(track);
    }
  }
}

type Listener = (event: unknown) => void;

class FakeDtlsTransport {
  state: RTCDtlsTransportState = "new";
  private readonly listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, listener: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }

  setState(next: RTCDtlsTransportState): void {
    this.state = next;
    for (const listener of this.listeners.get("statechange") ?? []) {
      listener({});
    }
  }
}

class FakePeerConnection {
  connectionState: RTCPeerConnectionState = "new";
  iceConnectionState: RTCIceConnectionState = "new";
  iceGatheringState: RTCIceGatheringState = "new";
  signalingState: RTCSignalingState = "stable";
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;

  closed = false;
  closeCalls = 0;
  addedTracks: FakeTrack[] = [];
  addedIceCandidates: RTCIceCandidateInit[] = [];
  createdOffers: Array<RTCOfferOptions | undefined> = [];
  setLocalDescriptions: RTCLocalSessionDescriptionInit[] = [];
  setRemoteDescriptions: RTCSessionDescriptionInit[] = [];
  dtlsTransport = new FakeDtlsTransport();

  private readonly listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, listener: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  totalListenerCount(): number {
    let total = 0;
    for (const set of this.listeners.values()) {
      total += set.size;
    }
    return total;
  }

  emit(type: string, event: unknown = {}): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }

  addTrack(track: FakeTrack): { transport: FakeDtlsTransport } {
    this.addedTracks.push(track);
    return { transport: this.dtlsTransport };
  }

  getSenders(): Array<{ transport: FakeDtlsTransport }> {
    return this.addedTracks.map(() => ({ transport: this.dtlsTransport }));
  }

  async createOffer(options?: RTCOfferOptions): Promise<RTCSessionDescriptionInit> {
    this.createdOffers.push(options);
    return {
      type: "offer",
      sdp: options?.iceRestart ? "v=0\r\nice-restart-offer\r\n" : "v=0\r\noffer\r\n",
    };
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: "answer", sdp: "v=0\r\nanswer\r\n" };
  }

  async setLocalDescription(desc: RTCLocalSessionDescriptionInit): Promise<void> {
    this.setLocalDescriptions.push(desc);
    if (desc.type === "rollback" || !desc.type) {
      this.localDescription = null;
      this.signalingState = "stable";
      return;
    }
    this.localDescription =
      desc.sdp !== undefined
        ? { type: desc.type, sdp: desc.sdp }
        : { type: desc.type };
    this.signalingState =
      desc.type === "offer" ? "have-local-offer" : "stable";
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.setRemoteDescriptions.push(desc);
    this.remoteDescription = desc;
    this.signalingState =
      desc.type === "offer" ? "have-remote-offer" : "stable";
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    this.addedIceCandidates.push(candidate);
  }

  close(): void {
    this.closed = true;
    this.closeCalls += 1;
    this.connectionState = "closed";
    this.iceConnectionState = "closed";
    this.signalingState = "closed";
  }
}

function createFakeAudioElement(withSinkId = true) {
  let sinkIdApplied: string | null = null;
  const el = {
    muted: false,
    srcObject: null as MediaStream | null,
    playCalls: 0,
    play: async () => {
      el.playCalls += 1;
    },
    ...(withSinkId
      ? {
          setSinkId: async (id: string) => {
            sinkIdApplied = id;
          },
        }
      : {}),
    getAppliedSinkId: () => sinkIdApplied,
  };
  return el as unknown as AudioSinkElement & {
    playCalls: number;
    getAppliedSinkId: () => string | null;
  };
}

describe("iceConfig.buildIceServerConfig", () => {
  it("defaults to public STUN servers when no env vars are provided", () => {
    const config = buildIceServerConfig({});
    assert.deepEqual(config.iceServers, DEFAULT_STUN_SERVERS);
    assert.equal(config.iceCandidatePoolSize, 4);
  });

  it("supports custom STUN URLs, keeps Google STUN as fallback, and adds optional TURN", () => {
    const config = buildIceServerConfig({
      stunUrls: "stun:custom.stun:3478, stun:backup.stun:3478",
      turnUrls: "turn:turn.example.com:3478,turns:turn.example.com:5349",
      turnUsername: "bau-user",
      turnCredential: "bau-secret",
    });

    assert.equal(config.iceServers?.length, 3);
    assert.deepEqual(config.iceServers?.[0], {
      urls: ["stun:custom.stun:3478", "stun:backup.stun:3478"],
    });
    assert.deepEqual(config.iceServers?.[1], {
      urls: [...GOOGLE_FALLBACK_STUN_URLS],
    });
    assert.deepEqual(config.iceServers?.[2], {
      urls: ["turn:turn.example.com:3478", "turns:turn.example.com:5349"],
      username: "bau-user",
      credential: "bau-secret",
    });
  });

  it("deduplicates Google STUN fallback when already provided in custom STUN URLs", () => {
    const config = buildIceServerConfig({
      stunUrls: "stun:stun.l.google.com:19302,stun:custom.stun:3478",
    });

    assert.equal(config.iceServers?.length, 2);
    assert.deepEqual(config.iceServers?.[1], {
      urls: [
        "stun:stun1.l.google.com:19302",
        "stun:stun2.l.google.com:19302",
      ],
    });
  });

  it("rejects invalid STUN/TURN URL schemes", () => {
    assert.throws(
      () => buildIceServerConfig({ stunUrls: "http://not-stun.example.com" }),
      /Invalid STUN URL/,
    );
    assert.throws(
      () => buildIceServerConfig({ turnUrls: "stun:wrong-scheme:3478" }),
      /Invalid TURN URL/,
    );
  });
});

describe("media helpers", () => {
  it("requests mono audio with AEC, NS, and AGC enabled", async () => {
    let captured: MediaStreamConstraints | null = null;
    const stream = new FakeMediaStream([new FakeTrack()]) as unknown as MediaStream;
    const mediaDevices: MediaDevicesLike = {
      getUserMedia: async (constraints) => {
        captured = constraints;
        return stream;
      },
    };

    const result = await requestMicrophoneStream(mediaDevices);
    assert.equal(result, stream);
    assert.deepEqual(captured, {
      audio: AUDIO_CONSTRAINTS,
      video: false,
    });
    assert.equal(AUDIO_CONSTRAINTS.channelCount, 1);
    assert.equal(AUDIO_CONSTRAINTS.echoCancellation, true);
    assert.equal(AUDIO_CONSTRAINTS.noiseSuppression, true);
    assert.equal(AUDIO_CONSTRAINTS.autoGainControl, true);
  });

  it("categorizes common getUserMedia errors clearly", () => {
    assert.equal(
      categorizeMediaError({ name: "NotAllowedError" }).category,
      "permission_denied",
    );
    assert.equal(
      categorizeMediaError({ name: "NotFoundError" }).category,
      "not_found",
    );
    assert.equal(
      categorizeMediaError({ name: "NotReadableError" }).category,
      "device_busy",
    );
    assert.equal(
      categorizeMediaError({ name: "OverconstrainedError" }).category,
      "overconstrained",
    );
    assert.equal(
      categorizeMediaError({ name: "SecurityError" }).category,
      "not_supported",
    );
    assert.equal(categorizeMediaError(new Error("boom")).category, "unknown");
  });

  it("wraps getUserMedia rejections in MediaAccessError", async () => {
    const mediaDevices: MediaDevicesLike = {
      getUserMedia: async () => {
        throw { name: "NotAllowedError" };
      },
    };

    await assert.rejects(
      () => requestMicrophoneStream(mediaDevices),
      (err: unknown) =>
        err instanceof MediaAccessError &&
        err.categorized.category === "permission_denied",
    );
  });

  it("guards setSinkId with feature detection and lists output devices", async () => {
    const supportedEl = createFakeAudioElement(true);
    const unsupportedEl = createFakeAudioElement(false);

    assert.equal(supportsSetSinkId(supportedEl), true);
    assert.equal(supportsSetSinkId(unsupportedEl), false);

    const applied = await applyAudioOutputDevice(supportedEl, "spk-2");
    assert.deepEqual(applied, {
      supported: true,
      applied: true,
      deviceId: "spk-2",
    });
    assert.equal(supportedEl.getAppliedSinkId(), "spk-2");

    const skipped = await applyAudioOutputDevice(unsupportedEl, "spk-2");
    assert.deepEqual(skipped, {
      supported: false,
      applied: false,
      deviceId: null,
    });

    const outputs = await listAudioOutputDevices({
      getUserMedia: async () => new FakeMediaStream() as unknown as MediaStream,
      enumerateDevices: async () =>
        [
          { kind: "audioinput", deviceId: "mic-1", label: "Mic" },
          { kind: "audiooutput", deviceId: "out-1", label: "" },
          { kind: "audiooutput", deviceId: "out-2", label: "Headphones" },
        ] as MediaDeviceInfo[],
    });

    assert.deepEqual(outputs, [
      { deviceId: "out-1", label: "Speaker 1" },
      { deviceId: "out-2", label: "Headphones" },
    ]);
  });
});

describe("WebRTCAudioEngine", () => {
  it("initiates offer, queues ICE until remoteDescription is set, toggles mute, and tracks DTLS encryption", async () => {
    const offers: ClientOfferAnswerPayload[] = [];
    const answers: ClientOfferAnswerPayload[] = [];
    const candidates: ClientIceCandidatePayload[] = [];
    const snapshots: ConnectionSnapshot[] = [];
    const errors: WebRTCEngineError[] = [];
    const pcRef: { current: FakePeerConnection | null } = { current: null };

    const localTrack = new FakeTrack();
    const localStream = new FakeMediaStream([localTrack]) as unknown as MediaStream;
    const remoteTrack = new FakeTrack();
    const remoteStream = new FakeMediaStream([remoteTrack]) as unknown as MediaStream;
    const audioEl = createFakeAudioElement(true);

    const engine = new WebRTCAudioEngine({
      signaling: {
        sendOffer: (p) => offers.push(p),
        sendAnswer: (p) => answers.push(p),
        sendIceCandidate: (p) => candidates.push(p),
      },
      callbacks: {
        onStateChange: (s) => snapshots.push(s),
        onError: (e) => errors.push(e),
      },
      createPeerConnection: () => {
        pcRef.current = new FakePeerConnection();
        return pcRef.current as unknown as RTCPeerConnection;
      },
      createMediaStream: () => new FakeMediaStream() as unknown as MediaStream,
    });

    const started = await engine.startSession({
      roomId: "room-1",
      role: "initiator",
      polite: false,
      localStream,
      audioElement: audioEl,
    });
    assert.equal(started, true);
    const activePc = pcRef.current;
    assert.ok(activePc);
    assert.equal(offers.length, 1);
    assert.equal(offers[0]?.roomId, "room-1");
    assert.equal(offers[0]?.sdp.type, "offer");

    // ICE candidates arriving before remoteDescription must be queued in order.
    await engine.handleIceCandidate({
      roomId: "room-1",
      from: "partner",
      candidate: { candidate: "cand-1", sdpMid: "0", sdpMLineIndex: 0 },
    });
    await engine.handleIceCandidate({
      roomId: "room-1",
      from: "partner",
      candidate: { candidate: "cand-2", sdpMid: "0", sdpMLineIndex: 0 },
    });
    assert.equal(activePc.addedIceCandidates.length, 0);

    // Mismatched roomId must be ignored.
    await engine.handleIceCandidate({
      roomId: "other-room",
      from: "stranger",
      candidate: { candidate: "bad-cand" },
    });

    // Applying answer flushes queued ICE candidates in order.
    await engine.handleAnswer({
      roomId: "room-1",
      from: "partner",
      sdp: { type: "answer", sdp: "v=0\r\nanswer\r\n" },
    });
    assert.deepEqual(
      activePc.addedIceCandidates.map((c) => c.candidate),
      ["cand-1", "cand-2"],
    );

    // Remote track attaches to audio element.
    activePc.emit("track", { track: remoteTrack, streams: [remoteStream] });
    assert.equal(audioEl.srcObject, remoteStream);
    assert.equal(engine.getSnapshot().hasRemoteTrack, true);

    // DTLS transport state transitions drive encryption indicator.
    activePc.dtlsTransport.setState("connecting");
    assert.equal(engine.getSnapshot().encryptionState, "negotiating");
    activePc.dtlsTransport.setState("connected");
    assert.equal(engine.getSnapshot().encryptionState, "encrypted");

    // Mic mute toggles track.enabled without closing PC.
    assert.equal(engine.toggleMicMute(), true);
    assert.equal(localTrack.enabled, false);
    assert.equal(activePc.closed, false);
    assert.equal(engine.toggleMicMute(), false);
    assert.equal(localTrack.enabled, true);

    // Speaker mute and setSinkId.
    assert.equal(engine.toggleSpeakerMute(), true);
    assert.equal(audioEl.muted, true);
    const sinkRes = await engine.setAudioOutputDevice("headset-1");
    assert.equal(sinkRes.applied, true);
    assert.equal(engine.getSnapshot().audioOutputDeviceId, "headset-1");

    // Local ICE candidate is serialized and forwarded.
    activePc.emit("icecandidate", {
      candidate: {
        candidate: "local-cand-1",
        sdpMid: "0",
        sdpMLineIndex: 0,
        usernameFragment: "ufrag",
        toJSON: () => ({
          candidate: "local-cand-1",
          sdpMid: "0",
          sdpMLineIndex: 0,
          usernameFragment: "ufrag",
        }),
      },
    });
    assert.deepEqual(candidates, [
      {
        roomId: "room-1",
        candidate: {
          candidate: "local-cand-1",
          sdpMid: "0",
          sdpMLineIndex: 0,
          usernameFragment: "ufrag",
        },
      },
    ]);

    // Teardown closes PC, removes all listeners, clears audio element, stops all tracks.
    engine.teardown();
    assert.equal(activePc.closed, true);
    assert.equal(activePc.totalListenerCount(), 0);
    assert.equal(activePc.dtlsTransport.listenerCount("statechange"), 0);
    assert.equal(localTrack.readyState, "ended");
    assert.equal(remoteTrack.readyState, "ended");
    assert.equal(audioEl.srcObject, null);
    assert.equal(engine.getSnapshot().encryptionState, "inactive");
    assert.equal(errors.length, 0);
    assert.ok(snapshots.length > 0);
    assert.equal(answers.length, 0);
  });

  it("resolves glare safely: impolite ignores colliding offer, polite rolls back and answers", async () => {
    // 1. Impolite peer with local offer ignores colliding incoming offer.
    let impolitePc: FakePeerConnection | null = null;
    const impoliteAnswers: ClientOfferAnswerPayload[] = [];
    const impolite = new WebRTCAudioEngine({
      signaling: {
        sendOffer: () => {},
        sendAnswer: (p) => impoliteAnswers.push(p),
        sendIceCandidate: () => {},
      },
      createPeerConnection: () => {
        impolitePc = new FakePeerConnection();
        return impolitePc as unknown as RTCPeerConnection;
      },
    });

    await impolite.startSession({
      roomId: "glare-1",
      role: "initiator",
      polite: false,
      localStream: new FakeMediaStream([new FakeTrack()]) as unknown as MediaStream,
    });
    assert.equal(impolitePc!.signalingState, "have-local-offer");

    await impolite.handleOffer({
      roomId: "glare-1",
      from: "peer",
      sdp: { type: "offer", sdp: "v=0\r\ncolliding-offer\r\n" },
    });
    assert.equal(impoliteAnswers.length, 0);
    assert.equal(impolitePc!.setRemoteDescriptions.length, 0);

    // 2. Polite peer experiencing collision rolls back and sends answer.
    let politePc: FakePeerConnection | null = null;
    const politeAnswers: ClientOfferAnswerPayload[] = [];
    const polite = new WebRTCAudioEngine({
      signaling: {
        sendOffer: () => {},
        sendAnswer: (p) => politeAnswers.push(p),
        sendIceCandidate: () => {},
      },
      createPeerConnection: () => {
        politePc = new FakePeerConnection();
        return politePc as unknown as RTCPeerConnection;
      },
    });

    await polite.startSession({
      roomId: "glare-2",
      role: "responder",
      polite: true,
      localStream: new FakeMediaStream([new FakeTrack()]) as unknown as MediaStream,
    });
    // Simulate mid-call renegotiation collision on the polite peer.
    politePc!.signalingState = "have-local-offer";

    await polite.handleOffer({
      roomId: "glare-2",
      from: "peer",
      sdp: { type: "offer", sdp: "v=0\r\nremote-offer\r\n" },
    });
    assert.equal(politePc!.setLocalDescriptions[0]?.type, "rollback");
    assert.equal(politeAnswers.length, 1);
    assert.equal(politeAnswers[0]?.sdp.type, "answer");

    impolite.dispose();
    polite.dispose();
  });

  it("supports clean partner switch via startSession teardown without leaking tracks", async () => {
    const pcs: FakePeerConnection[] = [];
    const engine = new WebRTCAudioEngine({
      signaling: {
        sendOffer: () => {},
        sendAnswer: () => {},
        sendIceCandidate: () => {},
      },
      createPeerConnection: () => {
        const pc = new FakePeerConnection();
        pcs.push(pc);
        return pc as unknown as RTCPeerConnection;
      },
    });

    const firstTrack = new FakeTrack();
    await engine.startSession({
      roomId: "room-a",
      role: "responder",
      polite: true,
      localStream: new FakeMediaStream([firstTrack]) as unknown as MediaStream,
    });

    const secondTrack = new FakeTrack();
    await engine.startSession({
      roomId: "room-b",
      role: "initiator",
      polite: false,
      localStream: new FakeMediaStream([secondTrack]) as unknown as MediaStream,
    });

    assert.equal(pcs.length, 2);
    assert.equal(pcs[0]!.closed, true);
    assert.equal(pcs[0]!.totalListenerCount(), 0);
    assert.equal(firstTrack.readyState, "ended");
    assert.equal(secondTrack.readyState, "live");
    assert.equal(engine.getRoomId(), "room-b");

    // Restart ICE issues iceRestart offer on active PC.
    await engine.restartIce();
    assert.equal(pcs[1]!.createdOffers.at(-1)?.iceRestart, true);

    engine.dispose();
    assert.equal(pcs[1]!.closed, true);
    assert.equal(secondTrack.readyState, "ended");
    assert.equal(engine.getSnapshot().isDisposed, true);
  });

  it("validates chat payloads and relays P2P messages/typing over RTCDataChannel", async () => {
    assert.equal(parseDataChannelPayload("not json"), null);
    assert.equal(parseDataChannelPayload(JSON.stringify({ type: "chat", id: "1", text: "   " })), null);
    assert.deepEqual(
      parseDataChannelPayload(JSON.stringify({ type: "typing", isTyping: true })),
      { type: "typing", isTyping: true },
    );

    const overlong = "a".repeat(MAX_CHAT_MESSAGE_LENGTH + 50);
    const parsedLong = parseDataChannelPayload(
      JSON.stringify({ type: "chat", id: "long", text: overlong, sentAt: 123 }),
    );
    assert.equal(parsedLong?.type, "chat");
    if (parsedLong?.type === "chat") {
      assert.equal(parsedLong.text.length, MAX_CHAT_MESSAGE_LENGTH);
    }

    const received: ChatMessage[] = [];
    const typingStates: boolean[] = [];
    const dcListeners = new Map<string, Set<Listener>>();
    const sentPayloads: string[] = [];
    let dcClosed = false;

    const fakeChannel = {
      label: "chat",
      readyState: "connecting" as RTCDataChannelState,
      addEventListener: (type: string, listener: Listener) => {
        let set = dcListeners.get(type);
        if (!set) {
          set = new Set();
          dcListeners.set(type, set);
        }
        set.add(listener);
      },
      removeEventListener: (type: string, listener: Listener) => {
        dcListeners.get(type)?.delete(listener);
      },
      send: (data: string) => {
        sentPayloads.push(data);
      },
      close: () => {
        dcClosed = true;
        fakeChannel.readyState = "closed";
      },
      emit: (type: string, event: unknown = {}) => {
        for (const listener of dcListeners.get(type) ?? []) {
          listener(event);
        }
      },
    };

    const pcRef: { current: (FakePeerConnection & { createDataChannel?: (label: string) => unknown }) | null } = {
      current: null,
    };

    const engine = new WebRTCAudioEngine({
      signaling: {
        sendOffer: () => {},
        sendAnswer: () => {},
        sendIceCandidate: () => {},
      },
      callbacks: {
        onChatMessage: (m) => received.push(m),
        onPartnerTyping: (t) => typingStates.push(t),
      },
      createPeerConnection: () => {
        const pc = new FakePeerConnection() as FakePeerConnection & {
          createDataChannel: (label: string) => unknown;
        };
        pc.createDataChannel = () => fakeChannel;
        pcRef.current = pc;
        return pc as unknown as RTCPeerConnection;
      },
    });

    await engine.startSession({
      roomId: "chat-room",
      role: "initiator",
      polite: false,
      localStream: new FakeMediaStream([new FakeTrack()]) as unknown as MediaStream,
    });

    // Channel not yet open -> send returns null safely.
    assert.equal(engine.sendChatMessage("hi"), null);

    fakeChannel.readyState = "open";
    fakeChannel.emit("open");
    assert.equal(engine.getSnapshot().isDataChannelOpen, true);

    const outgoing = engine.sendChatMessage("  Hello BAU!  ");
    assert.ok(outgoing);
    assert.equal(outgoing.text, "Hello BAU!");
    assert.equal(outgoing.sender, "me");
    assert.equal(sentPayloads.length, 1);

    engine.sendTypingStatus(true);
    assert.equal(sentPayloads.length, 2);

    fakeChannel.emit("message", {
      data: JSON.stringify({ type: "typing", isTyping: true }),
    });
    fakeChannel.emit("message", {
      data: JSON.stringify({ type: "chat", id: "p1", text: "Hey there!", sentAt: 500 }),
    });
    assert.deepEqual(typingStates, [true, false]);
    assert.equal(received.length, 1);
    assert.equal(received[0]?.text, "Hey there!");
    assert.equal(received[0]?.sender, "partner");

    engine.teardown();
    assert.equal(dcClosed, true);
    assert.equal(engine.getSnapshot().isDataChannelOpen, false);
    assert.equal(
      [...dcListeners.values()].reduce((acc, set) => acc + set.size, 0),
      0,
    );
  });
});
