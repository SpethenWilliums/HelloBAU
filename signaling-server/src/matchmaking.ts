import { randomUUID } from "node:crypto";
import type { MatchPayload } from "./types.js";

export interface RoomSession {
  readonly roomId: string;
  readonly partnerId: string;
}

export interface LeftRoomResult {
  readonly roomId: string;
  readonly partnerId: string;
}

export type FindPartnerResult =
  | { readonly type: "ignored" }
  | { readonly type: "already_in_room"; readonly session: RoomSession }
  | { readonly type: "already_queued"; readonly position: number }
  | { readonly type: "queued"; readonly position: number }
  | {
      readonly type: "matched";
      readonly initiatorId: string;
      readonly responderId: string;
      readonly initiatorPayload: MatchPayload;
      readonly responderPayload: MatchPayload;
    };

export interface LeaveCallResult {
  readonly leftQueue: boolean;
  readonly leftRoom: LeftRoomResult | null;
}

export interface NextPartnerResult {
  readonly leftRoom: LeftRoomResult | null;
  readonly matchResult: FindPartnerResult;
}

/**
 * Strictly in-memory matchmaking queue and active room registry.
 *
 * Invariants:
 * - No socket ID appears in waitingQueue more than once (enforced by Set).
 * - JavaScript Set iteration order is insertion order, giving O(1) FIFO queue semantics.
 * - No socket ID is simultaneously in waitingQueue and activeRooms.
 * - Every activeRooms entry is symmetric (A -> {roomId, B} iff B -> {roomId, A}) and A !== B.
 * - Only connected sockets remain in waitingQueue or activeRooms.
 */
export class MatchmakingState {
  private readonly connected = new Set<string>();
  private readonly waitingQueue = new Set<string>();
  private readonly activeRooms = new Map<string, RoomSession>();

  get onlineCount(): number {
    return this.connected.size;
  }

  get queueSize(): number {
    return this.waitingQueue.size;
  }

  get activeRoomCount(): number {
    return this.activeRooms.size / 2;
  }

  connect(socketId: string): void {
    this.connected.add(socketId);
  }

  disconnect(socketId: string): LeaveCallResult {
    const result = this.leaveCall(socketId);
    this.connected.delete(socketId);
    return result;
  }

  getSession(socketId: string): RoomSession | undefined {
    return this.activeRooms.get(socketId);
  }

  isQueued(socketId: string): boolean {
    return this.waitingQueue.has(socketId);
  }

  leaveQueue(socketId: string): boolean {
    return this.waitingQueue.delete(socketId);
  }

  findPartner(socketId: string): FindPartnerResult {
    if (!this.connected.has(socketId)) {
      return { type: "ignored" };
    }

    const existingSession = this.activeRooms.get(socketId);
    if (existingSession) {
      return { type: "already_in_room", session: existingSession };
    }

    if (this.waitingQueue.has(socketId)) {
      return {
        type: "already_queued",
        position: this.getQueuePosition(socketId),
      };
    }

    while (this.waitingQueue.size > 0) {
      const next = this.waitingQueue.values().next();
      if (next.done) break;

      const waitingId = next.value;
      this.waitingQueue.delete(waitingId);

      // Guard against self-pairing, stale socket IDs, or already-paired sockets.
      if (
        waitingId === socketId ||
        !this.connected.has(waitingId) ||
        this.activeRooms.has(waitingId)
      ) {
        continue;
      }

      const roomId = randomUUID();
      this.activeRooms.set(waitingId, { roomId, partnerId: socketId });
      this.activeRooms.set(socketId, { roomId, partnerId: waitingId });

      // Deterministic roles prevent WebRTC offer/answer glare:
      // - The newly arriving peer initiates the offer (polite: false).
      // - The waiting peer responds (polite: true).
      return {
        type: "matched",
        initiatorId: socketId,
        responderId: waitingId,
        initiatorPayload: {
          roomId,
          partnerId: waitingId,
          role: "initiator",
          polite: false,
        },
        responderPayload: {
          roomId,
          partnerId: socketId,
          role: "responder",
          polite: true,
        },
      };
    }

    this.waitingQueue.add(socketId);
    return { type: "queued", position: this.waitingQueue.size };
  }

  leaveCall(socketId: string): LeaveCallResult {
    const leftQueue = this.waitingQueue.delete(socketId);
    const session = this.activeRooms.get(socketId);

    if (!session) {
      return { leftQueue, leftRoom: null };
    }

    this.activeRooms.delete(socketId);

    const partnerSession = this.activeRooms.get(session.partnerId);
    if (
      partnerSession &&
      partnerSession.roomId === session.roomId &&
      partnerSession.partnerId === socketId
    ) {
      this.activeRooms.delete(session.partnerId);
    }

    const partnerStillConnected =
      session.partnerId !== socketId && this.connected.has(session.partnerId);

    return {
      leftQueue,
      leftRoom: partnerStillConnected
        ? { roomId: session.roomId, partnerId: session.partnerId }
        : null,
    };
  }

  nextPartner(socketId: string): NextPartnerResult {
    if (!this.connected.has(socketId)) {
      return { leftRoom: null, matchResult: { type: "ignored" } };
    }

    const { leftRoom } = this.leaveCall(socketId);
    const matchResult = this.findPartner(socketId);

    return { leftRoom, matchResult };
  }

  /**
   * Returns the verified partner socket ID if and only if:
   * - Sender is connected and currently mapped to the supplied roomId.
   * - Partner is a different, connected socket reciprocally mapped to the same roomId.
   */
  resolveRelayTarget(senderId: string, roomId: string): string | null {
    if (!this.connected.has(senderId)) {
      return null;
    }

    const senderSession = this.activeRooms.get(senderId);
    if (!senderSession || senderSession.roomId !== roomId) {
      return null;
    }

    const { partnerId } = senderSession;
    if (partnerId === senderId || !this.connected.has(partnerId)) {
      return null;
    }

    const partnerSession = this.activeRooms.get(partnerId);
    if (
      !partnerSession ||
      partnerSession.roomId !== roomId ||
      partnerSession.partnerId !== senderId
    ) {
      return null;
    }

    return partnerId;
  }

  private getQueuePosition(socketId: string): number {
    let index = 1;
    for (const id of this.waitingQueue) {
      if (id === socketId) return index;
      index += 1;
    }
    return 0;
  }
}
