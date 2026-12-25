import type { RefCallback } from "react";
import type { PartnerLeaveReason } from "../signaling/types";
import type { ChatMessage } from "../webrtc/chat";
import type {
  ConnectionSnapshot,
  EncryptionState,
  MediaErrorCategory,
  SinkIdResult,
} from "../webrtc/types";

export type CallStatus =
  | "idle"
  | "connecting"
  | "searching"
  | "in_call"
  | "reconnecting"
  | "partner_left";

export type CallErrorCode =
  | "MIC_ERROR"
  | "SIGNALING_ERROR"
  | "CONNECTION_FAILED"
  | "TIMEOUT"
  | "UNKNOWN";

export interface CallError {
  readonly code: CallErrorCode;
  readonly message: string;
  readonly mediaCategory?: MediaErrorCategory | undefined;
  readonly recoverable: boolean;
}

export interface CallSessionState {
  readonly status: CallStatus;
  readonly onlineCount: number;
  readonly queuePosition: number | null;
  readonly roomId: string | null;
  readonly partnerLeaveReason: PartnerLeaveReason | null;
  readonly isMicMuted: boolean;
  readonly isSpeakerMuted: boolean;
  readonly encryptionState: EncryptionState;
  readonly connectionState: RTCPeerConnectionState;
  readonly iceConnectionState: RTCIceConnectionState;
  readonly iceGatheringState: RTCIceGatheringState;
  readonly audioOutputDeviceId: string | null;
  readonly canSelectAudioOutput: boolean;
  readonly isAutoplayBlocked: boolean;
  readonly isDataChannelOpen: boolean;
  readonly messages: readonly ChatMessage[];
  readonly isPartnerTyping: boolean;
  readonly isSocketConnected: boolean;
  readonly isBusy: boolean;
  readonly error: CallError | null;
}

export interface CallSessionActions {
  start: () => Promise<void>;
  nextPartner: () => Promise<void>;
  findNew: () => Promise<void>;
  leave: () => void;
  toggleMicMute: () => boolean;
  setMicMuted: (muted: boolean) => boolean;
  toggleSpeakerMute: () => boolean;
  setSpeakerMuted: (muted: boolean) => boolean;
  setAudioOutputDevice: (deviceId: string) => Promise<SinkIdResult>;
  sendChatMessage: (text: string) => boolean;
  setTyping: (isTyping: boolean) => void;
  unlockAudio: () => Promise<boolean>;
  clearError: () => void;
  audioRef: RefCallback<HTMLAudioElement>;
}

export type CallSessionController = CallSessionState & CallSessionActions;

export interface UseCallSessionOptions {
  /** Override `NEXT_PUBLIC_SIGNALING_URL`. */
  readonly signalingUrl?: string | undefined;
  /**
   * When true, connects Socket.io on mount solely to display live online count
   * before the user taps Start. Defaults to false for strict zero-connection idle privacy.
   */
  readonly autoConnectForOnlineCount?: boolean | undefined;
  /**
   * When true, requests microphone permission immediately when the app mounts
   * instead of waiting for the user to tap Start.
   */
  readonly requestMicOnMount?: boolean | undefined;
  /** Max time to stay in `reconnecting` before falling back cleanly. */
  readonly reconnectTimeoutMs?: number | undefined;
  /** Brief grace period on WebRTC `disconnected` before triggering ICE restart. */
  readonly iceRestartDelayMs?: number | undefined;
}

export type CallSessionAction =
  | { readonly type: "SET_STATUS"; readonly status: CallStatus }
  | { readonly type: "SET_ONLINE_COUNT"; readonly count: number }
  | { readonly type: "SET_SOCKET_CONNECTED"; readonly connected: boolean }
  | { readonly type: "QUEUE_JOINED"; readonly position: number }
  | { readonly type: "QUEUE_LEFT" }
  | { readonly type: "MATCHED"; readonly roomId: string }
  | { readonly type: "CALL_CONNECTED" }
  | { readonly type: "RECONNECTING" }
  | {
      readonly type: "PARTNER_LEFT";
      readonly reason: PartnerLeaveReason;
      readonly error?: CallError | undefined;
    }
  | { readonly type: "WEBRTC_SNAPSHOT"; readonly snapshot: ConnectionSnapshot }
  | { readonly type: "SET_MIC_MUTED"; readonly muted: boolean }
  | { readonly type: "SET_SPEAKER_MUTED"; readonly muted: boolean }
  | {
      readonly type: "SET_AUDIO_OUTPUT_SUPPORT";
      readonly supported: boolean;
    }
  | { readonly type: "SET_AUDIO_OUTPUT_DEVICE"; readonly deviceId: string | null }
  | { readonly type: "SET_AUTOPLAY_BLOCKED"; readonly blocked: boolean }
  | { readonly type: "ADD_CHAT_MESSAGE"; readonly message: ChatMessage }
  | { readonly type: "SET_PARTNER_TYPING"; readonly isTyping: boolean }
  | { readonly type: "CLEAR_CHAT" }
  | { readonly type: "SET_BUSY"; readonly isBusy: boolean }
  | { readonly type: "SET_ERROR"; readonly error: CallError }
  | { readonly type: "CLEAR_ERROR" }
  | {
      readonly type: "RESET_TO_IDLE";
      readonly error?: CallError | undefined;
      readonly preserveMicMute?: boolean | undefined;
    };
