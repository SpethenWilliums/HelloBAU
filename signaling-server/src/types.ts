export type PeerRole = "initiator" | "responder";

export type PartnerLeaveReason = "left" | "next" | "disconnected";

export type SignalingErrorCode =
  | "INVALID_PAYLOAD"
  | "INVALID_ROOM"
  | "ALREADY_IN_ROOM";

export interface OnlineCountPayload {
  count: number;
}

export interface QueueJoinedPayload {
  position: number;
}

export interface MatchPayload {
  roomId: string;
  partnerId: string;
  role: PeerRole;
  /**
   * Perfect Negotiation role flag:
   * - initiator has polite: false (sends initial offer, ignores colliding offers)
   * - responder has polite: true (rolls back on glare, answers incoming offers)
   */
  polite: boolean;
}

export interface PartnerLeftPayload {
  roomId: string;
  reason: PartnerLeaveReason;
}

export interface SignalingErrorPayload {
  code: SignalingErrorCode;
  message: string;
}

export interface SessionDescriptionPayload {
  type: "offer" | "answer";
  sdp?: string | undefined;
}

export interface IceCandidateInitPayload {
  candidate?: string | undefined;
  sdpMid?: string | null | undefined;
  sdpMLineIndex?: number | null | undefined;
  usernameFragment?: string | null | undefined;
}

export interface ClientOfferAnswerPayload {
  roomId: string;
  sdp: SessionDescriptionPayload;
}

export interface ClientIceCandidatePayload {
  roomId: string;
  candidate: IceCandidateInitPayload;
}

export interface ServerOfferAnswerPayload {
  roomId: string;
  from: string;
  sdp: SessionDescriptionPayload;
}

export interface ServerIceCandidatePayload {
  roomId: string;
  from: string;
  candidate: IceCandidateInitPayload;
}

export interface ServerToClientEvents {
  online_count: (payload: OnlineCountPayload) => void;
  queue_joined: (payload: QueueJoinedPayload) => void;
  queue_left: () => void;
  matched: (payload: MatchPayload) => void;
  partner_left: (payload: PartnerLeftPayload) => void;
  webrtc_offer: (payload: ServerOfferAnswerPayload) => void;
  webrtc_answer: (payload: ServerOfferAnswerPayload) => void;
  webrtc_ice_candidate: (payload: ServerIceCandidatePayload) => void;
  signaling_error: (payload: SignalingErrorPayload) => void;
}

export interface ClientToServerEvents {
  find_partner: () => void;
  leave_queue: () => void;
  hang_up: () => void;
  next_partner: () => void;
  webrtc_offer: (payload: ClientOfferAnswerPayload) => void;
  webrtc_answer: (payload: ClientOfferAnswerPayload) => void;
  webrtc_ice_candidate: (payload: ClientIceCandidatePayload) => void;
}

const MAX_ROOM_ID_LENGTH = 128;
const MAX_SDP_LENGTH = 60_000;
const MAX_ICE_CANDIDATE_LENGTH = 4_096;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidRoomId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_ROOM_ID_LENGTH
  );
}

export function isValidOfferAnswerPayload(
  payload: unknown,
  expectedType: "offer" | "answer",
): payload is ClientOfferAnswerPayload {
  if (!isRecord(payload)) return false;
  if (!isValidRoomId(payload.roomId)) return false;
  if (!isRecord(payload.sdp)) return false;
  if (payload.sdp.type !== expectedType) return false;

  if (payload.sdp.sdp !== undefined) {
    if (
      typeof payload.sdp.sdp !== "string" ||
      payload.sdp.sdp.length > MAX_SDP_LENGTH
    ) {
      return false;
    }
  }

  return true;
}

export function isValidIceCandidatePayload(
  payload: unknown,
): payload is ClientIceCandidatePayload {
  if (!isRecord(payload)) return false;
  if (!isValidRoomId(payload.roomId)) return false;
  if (!isRecord(payload.candidate)) return false;

  const { candidate, sdpMid, sdpMLineIndex, usernameFragment } =
    payload.candidate;

  if (
    candidate !== undefined &&
    (typeof candidate !== "string" ||
      candidate.length > MAX_ICE_CANDIDATE_LENGTH)
  ) {
    return false;
  }

  if (sdpMid !== undefined && sdpMid !== null && typeof sdpMid !== "string") {
    return false;
  }

  if (
    sdpMLineIndex !== undefined &&
    sdpMLineIndex !== null &&
    (typeof sdpMLineIndex !== "number" ||
      !Number.isInteger(sdpMLineIndex) ||
      sdpMLineIndex < 0)
  ) {
    return false;
  }

  if (
    usernameFragment !== undefined &&
    usernameFragment !== null &&
    typeof usernameFragment !== "string"
  ) {
    return false;
  }

  return true;
}
