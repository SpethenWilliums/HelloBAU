import type { ChatMessage } from "./chat";
import type {
  ClientIceCandidatePayload,
  ClientOfferAnswerPayload,
  PeerRole,
} from "../signaling/types";

export type MediaErrorCategory =
  | "permission_denied"
  | "not_found"
  | "device_busy"
  | "overconstrained"
  | "not_supported"
  | "unknown";

export interface CategorizedMediaError {
  readonly category: MediaErrorCategory;
  readonly message: string;
  readonly originalName: string;
  readonly cause?: unknown;
}

/**
 * Standard WebRTC transport security indicator (DTLS-SRTP).
 * - "inactive": no active peer connection
 * - "negotiating": ICE / DTLS handshake in progress
 * - "encrypted": DTLS-SRTP transport connected
 * - "unavailable": connection failed, disconnected, or closed
 */
export type EncryptionState =
  | "inactive"
  | "negotiating"
  | "encrypted"
  | "unavailable";

export interface ConnectionSnapshot {
  readonly connectionState: RTCPeerConnectionState;
  readonly iceConnectionState: RTCIceConnectionState;
  readonly iceGatheringState: RTCIceGatheringState;
  readonly signalingState: RTCSignalingState;
  readonly encryptionState: EncryptionState;
  readonly isMicMuted: boolean;
  readonly isSpeakerMuted: boolean;
  readonly audioOutputDeviceId: string | null;
  readonly hasLocalTrack: boolean;
  readonly hasRemoteTrack: boolean;
  readonly isDataChannelOpen: boolean;
  readonly isDisposed: boolean;
}

export interface AudioOutputDevice {
  readonly deviceId: string;
  readonly label: string;
}

export interface SinkIdResult {
  readonly supported: boolean;
  readonly applied: boolean;
  readonly deviceId: string | null;
  readonly error?: string | undefined;
}

export interface WebRTCEngineError {
  readonly code:
    | "MEDIA_ERROR"
    | "OFFER_ERROR"
    | "ANSWER_ERROR"
    | "ICE_ERROR"
    | "PEER_CONNECTION_ERROR"
    | "AUDIO_OUTPUT_ERROR";
  readonly message: string;
  readonly mediaError?: CategorizedMediaError | undefined;
  readonly cause?: unknown;
}

export interface WebRTCSignalingBridge {
  sendOffer(payload: ClientOfferAnswerPayload): void;
  sendAnswer(payload: ClientOfferAnswerPayload): void;
  sendIceCandidate(payload: ClientIceCandidatePayload): void;
}

export interface WebRTCEngineCallbacks {
  onStateChange?: ((snapshot: ConnectionSnapshot) => void) | undefined;
  onRemoteStream?: ((stream: MediaStream | null) => void) | undefined;
  onAutoplayBlocked?: ((blocked: boolean) => void) | undefined;
  onChatMessage?: ((message: ChatMessage) => void) | undefined;
  onPartnerTyping?: ((isTyping: boolean) => void) | undefined;
  onError?: ((error: WebRTCEngineError) => void) | undefined;
}

export interface SessionInit {
  readonly roomId: string;
  readonly role: PeerRole;
  readonly polite: boolean;
  readonly localStream?: MediaStream | undefined;
  readonly audioElement?: HTMLMediaElement | null | undefined;
}

/**
 * Minimal structural interfaces so browser APIs can be injected in unit tests
 * without global monkey-patching.
 */
export interface MediaDevicesLike {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  enumerateDevices?: (() => Promise<MediaDeviceInfo[]>) | undefined;
}

export type AudioSinkElement = HTMLMediaElement & {
  setSinkId?: ((sinkId: string) => Promise<void>) | undefined;
};

export type PeerConnectionFactory = (
  config: RTCConfiguration,
) => RTCPeerConnection;

export interface WebRTCAudioEngineOptions {
  readonly signaling: WebRTCSignalingBridge;
  readonly callbacks?: WebRTCEngineCallbacks | undefined;
  readonly rtcConfig?: RTCConfiguration | undefined;
  readonly mediaDevices?: MediaDevicesLike | undefined;
  readonly createPeerConnection?: PeerConnectionFactory | undefined;
  readonly createMediaStream?: (() => MediaStream) | undefined;
  readonly maxQueuedIceCandidates?: number | undefined;
}
