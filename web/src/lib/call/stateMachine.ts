import { MAX_CHAT_MESSAGES } from "../webrtc/chat";
import type {
  CallSessionAction,
  CallSessionState,
  CallStatus,
} from "./types";

export const INITIAL_CALL_SESSION_STATE: CallSessionState = {
  status: "idle",
  onlineCount: 0,
  queuePosition: null,
  roomId: null,
  partnerLeaveReason: null,
  isMicMuted: false,
  isSpeakerMuted: false,
  encryptionState: "inactive",
  connectionState: "closed",
  iceConnectionState: "closed",
  iceGatheringState: "complete",
  audioOutputDeviceId: null,
  canSelectAudioOutput: false,
  isAutoplayBlocked: false,
  isDataChannelOpen: false,
  messages: [],
  isPartnerTyping: false,
  isSocketConnected: false,
  isBusy: false,
  error: null,
};

export function canStartCall(status: CallStatus): boolean {
  return status === "idle" || status === "partner_left";
}

export function canSwitchPartner(status: CallStatus): boolean {
  return (
    status === "in_call" ||
    status === "reconnecting" ||
    status === "searching" ||
    status === "connecting"
  );
}

export function canFindNewPartner(status: CallStatus): boolean {
  return status === "partner_left" || status === "idle";
}

export function canLeaveCall(status: CallStatus): boolean {
  return status !== "idle";
}

export function callSessionReducer(
  state: CallSessionState,
  action: CallSessionAction,
): CallSessionState {
  switch (action.type) {
    case "SET_STATUS":
      return {
        ...state,
        status: action.status,
      };

    case "SET_ONLINE_COUNT":
      return {
        ...state,
        onlineCount: Math.max(0, action.count),
      };

    case "SET_SOCKET_CONNECTED":
      return {
        ...state,
        isSocketConnected: action.connected,
      };

    case "QUEUE_JOINED":
      return {
        ...state,
        status: "searching",
        queuePosition: action.position,
        roomId: null,
        partnerLeaveReason: null,
        error: null,
      };

    case "QUEUE_LEFT":
      return {
        ...state,
        queuePosition: null,
      };

    case "MATCHED":
      return {
        ...state,
        status: "connecting",
        queuePosition: null,
        roomId: action.roomId,
        partnerLeaveReason: null,
        isAutoplayBlocked: false,
        isDataChannelOpen: false,
        messages: [],
        isPartnerTyping: false,
        error: null,
      };

    case "CALL_CONNECTED":
      return {
        ...state,
        status: "in_call",
        error: null,
      };

    case "RECONNECTING":
      return {
        ...state,
        status: "reconnecting",
      };

    case "PARTNER_LEFT":
      return {
        ...state,
        status: "partner_left",
        queuePosition: null,
        roomId: null,
        partnerLeaveReason: action.reason,
        encryptionState: "inactive",
        connectionState: "closed",
        iceConnectionState: "closed",
        iceGatheringState: "complete",
        isAutoplayBlocked: false,
        isDataChannelOpen: false,
        messages: [],
        isPartnerTyping: false,
        isBusy: false,
        error: action.error ?? null,
      };

    case "WEBRTC_SNAPSHOT":
      return {
        ...state,
        connectionState: action.snapshot.connectionState,
        iceConnectionState: action.snapshot.iceConnectionState,
        iceGatheringState: action.snapshot.iceGatheringState,
        encryptionState: action.snapshot.encryptionState,
        isMicMuted: action.snapshot.isMicMuted,
        isSpeakerMuted: action.snapshot.isSpeakerMuted,
        audioOutputDeviceId: action.snapshot.audioOutputDeviceId,
        isDataChannelOpen: action.snapshot.isDataChannelOpen,
      };

    case "SET_MIC_MUTED":
      return {
        ...state,
        isMicMuted: action.muted,
      };

    case "SET_SPEAKER_MUTED":
      return {
        ...state,
        isSpeakerMuted: action.muted,
      };

    case "SET_AUDIO_OUTPUT_SUPPORT":
      return {
        ...state,
        canSelectAudioOutput: action.supported,
      };

    case "SET_AUDIO_OUTPUT_DEVICE":
      return {
        ...state,
        audioOutputDeviceId: action.deviceId,
      };

    case "SET_AUTOPLAY_BLOCKED":
      return {
        ...state,
        isAutoplayBlocked: action.blocked,
      };

    case "ADD_CHAT_MESSAGE": {
      const next = [...state.messages, action.message];
      return {
        ...state,
        messages:
          next.length > MAX_CHAT_MESSAGES
            ? next.slice(next.length - MAX_CHAT_MESSAGES)
            : next,
        isPartnerTyping:
          action.message.sender === "partner" ? false : state.isPartnerTyping,
      };
    }

    case "SET_PARTNER_TYPING":
      return {
        ...state,
        isPartnerTyping: action.isTyping,
      };

    case "CLEAR_CHAT":
      return {
        ...state,
        messages: [],
        isPartnerTyping: false,
        isDataChannelOpen: false,
      };

    case "SET_BUSY":
      return {
        ...state,
        isBusy: action.isBusy,
      };

    case "SET_ERROR":
      return {
        ...state,
        error: action.error,
      };

    case "CLEAR_ERROR":
      return {
        ...state,
        error: null,
      };

    case "RESET_TO_IDLE":
      return {
        ...state,
        status: "idle",
        queuePosition: null,
        roomId: null,
        partnerLeaveReason: null,
        isMicMuted: action.preserveMicMute ? state.isMicMuted : false,
        encryptionState: "inactive",
        connectionState: "closed",
        iceConnectionState: "closed",
        iceGatheringState: "complete",
        isAutoplayBlocked: false,
        isDataChannelOpen: false,
        messages: [],
        isPartnerTyping: false,
        isBusy: false,
        error: action.error ?? null,
      };
  }
}
