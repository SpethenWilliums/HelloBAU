/**
 * Client-side mirror of the Step 1 signaling server contract
 * (`signaling-server/src/types.ts`). Kept self-contained so the
 * Next.js frontend builds independently on Netlify.
 */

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
