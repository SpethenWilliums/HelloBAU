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

export interface LastPartnerCooldown {
  readonly partnerId: string;
  readonly untilMs: number;
}

export interface MatchmakingOptions {
  /**
   * Cooldown window (ms) during which two users who just left a call
   * prefer matching with someone else before falling back to each other.
   */
  readonly lastPartnerCooldownMs?: number;
  /**
   * Number of oldest eligible waiting peers considered for random selection
   * (preserves FIFO priority while avoiding predictable back-to-back pairings).
   */
  readonly randomPoolSize?: number;
  /**
   * Minimum online user count required before enforcing last-partner cooldown
   * delays when no fresh candidate is waiting. When fewer users are online
   * (e.g., 2–4 users), pairs fall back immediately so nobody sits idle
   * unnecessarily (aside from the unavoidable 1 waiter on odd counts).
   */
  readonly cooldownMinOnlineUsers?: number;
  /** Clock function (injectable for unit tests). */
  readonly now?: () => number;
  /** RNG returning [0, 1) (injectable for unit tests). */
  readonly random?: () => number;
}

export type FindPartnerResult =
  | { readonly type: "ignored" }
  | { readonly type: "already_in_room"; readonly session: RoomSession }
  | {
      readonly type: "already_queued";
      readonly position: number;
      readonly retryAfterMs?: number;
    }
  | {
      readonly type: "queued";
      readonly position: number;
      readonly retryAfterMs?: number;
    }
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

const DEFAULT_LAST_PARTNER_COOLDOWN_MS = 10_000;
const DEFAULT_RANDOM_POOL_SIZE = 5;
const DEFAULT_COOLDOWN_MIN_ONLINE_USERS = 5;

/**
 * Strictly in-memory matchmaking queue and active room registry.
 *
 * Strategy: Priority FIFO + Last-Partner Cooldown + Light Random Pick.
 * - Prefers matching from the oldest `randomPoolSize` eligible peers in queue.
 * - Temporarily avoids re-pairing two users who just ended a call when other
 *   waiting users are available, and exposes `retryAfterMs` so a 2-user room
 *   never stays stuck in Searching forever.
 * - Zero disk/database persistence and zero IP/call-history tracking: all
 *   cooldown entries are ephemeral socket IDs cleared on disconnect.
 *
 * Invariants:
 * - No socket ID appears in waitingQueue more than once (enforced by Set).
 * - JavaScript Set iteration order is insertion order (FIFO).
 * - No socket ID is simultaneously in waitingQueue and activeRooms.
 * - Every activeRooms entry is symmetric (A -> {roomId, B} iff B -> {roomId, A}) and A !== B.
 * - Only connected sockets remain in waitingQueue, activeRooms, or lastPartners.
 */
export class MatchmakingState {
  private readonly connected = new Set<string>();
  private readonly waitingQueue = new Set<string>();
  private readonly activeRooms = new Map<string, RoomSession>();
  private readonly lastPartners = new Map<string, LastPartnerCooldown>();

  private readonly lastPartnerCooldownMs: number;
  private readonly randomPoolSize: number;
  private readonly cooldownMinOnlineUsers: number;
  private readonly now: () => number;
  private readonly random: () => number;

  constructor(options: MatchmakingOptions = {}) {
    this.lastPartnerCooldownMs =
      options.lastPartnerCooldownMs ?? DEFAULT_LAST_PARTNER_COOLDOWN_MS;
    this.randomPoolSize = Math.max(
      1,
      options.randomPoolSize ?? DEFAULT_RANDOM_POOL_SIZE,
    );
    this.cooldownMinOnlineUsers = Math.max(
      2,
      options.cooldownMinOnlineUsers ?? DEFAULT_COOLDOWN_MIN_ONLINE_USERS,
    );
    this.now = options.now ?? (() => Date.now());
    this.random = options.random ?? (() => Math.random());
  }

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
    const result = this.leaveCall(socketId, false);
    this.connected.delete(socketId);
    this.lastPartners.delete(socketId);

    // Purge any cooldown entry pointing to the disconnected socket so no
    // ghost socket IDs remain in memory.
    for (const [id, entry] of this.lastPartners) {
      if (entry.partnerId === socketId) {
        this.lastPartners.delete(id);
      }
    }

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
      const retryAfterMs = this.computeRetryAfterMs(socketId);
      return retryAfterMs !== undefined
        ? {
            type: "already_queued",
            position: this.getQueuePosition(socketId),
            retryAfterMs,
          }
        : {
            type: "already_queued",
            position: this.getQueuePosition(socketId),
          };
    }

    const matched = this.tryPairFromQueue(socketId);
    if (matched) {
      return matched;
    }

    this.waitingQueue.add(socketId);
    const retryAfterMs = this.computeRetryAfterMs(socketId);
    return retryAfterMs !== undefined
      ? { type: "queued", position: this.waitingQueue.size, retryAfterMs }
      : { type: "queued", position: this.waitingQueue.size };
  }

  /**
   * Re-checks whether an already-queued socket can now be paired (e.g., once
   * a last-partner cooldown expires and no other user joined in the meantime).
   */
  retryQueuedMatch(socketId: string): FindPartnerResult {
    if (
      !this.connected.has(socketId) ||
      this.activeRooms.has(socketId) ||
      !this.waitingQueue.has(socketId)
    ) {
      return { type: "ignored" };
    }

    const matched = this.tryPairFromQueue(socketId);
    if (matched) {
      this.waitingQueue.delete(socketId);
      return matched;
    }

    const retryAfterMs = this.computeRetryAfterMs(socketId);
    return retryAfterMs !== undefined
      ? {
          type: "already_queued",
          position: this.getQueuePosition(socketId),
          retryAfterMs,
        }
      : { type: "ignored" };
  }

  leaveCall(socketId: string, recordCooldown = true): LeaveCallResult {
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

    if (
      recordCooldown &&
      partnerStillConnected &&
      this.lastPartnerCooldownMs > 0
    ) {
      const untilMs = this.now() + this.lastPartnerCooldownMs;
      this.lastPartners.set(socketId, {
        partnerId: session.partnerId,
        untilMs,
      });
      this.lastPartners.set(session.partnerId, {
        partnerId: socketId,
        untilMs,
      });
    }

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

    const { leftRoom } = this.leaveCall(socketId, true);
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

  private tryPairFromQueue(socketId: string): FindPartnerResult | null {
    const nowMs = this.now();
    const freshCandidates: string[] = [];
    const cooldownCandidates: string[] = [];
    const staleIds: string[] = [];

    for (const candidateId of this.waitingQueue) {
      if (candidateId === socketId) {
        continue;
      }

      if (!this.connected.has(candidateId) || this.activeRooms.has(candidateId)) {
        staleIds.push(candidateId);
        continue;
      }

      if (this.getCooldownRemainingMs(socketId, candidateId, nowMs) > 0) {
        cooldownCandidates.push(candidateId);
        continue;
      }

      freshCandidates.push(candidateId);
      if (freshCandidates.length >= this.randomPoolSize) {
        break;
      }
    }

    for (const staleId of staleIds) {
      this.waitingQueue.delete(staleId);
    }

    // Prefer fresh (non-cooldown) partners whenever any exist.
    // When traffic is low (<= 4 online users by default) and no fresh peer
    // is waiting, fall back immediately so nobody is left sitting idle
    // (apart from the unavoidable 1 waiting peer on odd user counts).
    let pool: string[] = freshCandidates;
    if (
      pool.length === 0 &&
      cooldownCandidates.length > 0 &&
      this.connected.size < this.cooldownMinOnlineUsers
    ) {
      pool = cooldownCandidates;
    }

    if (pool.length === 0) {
      return null;
    }

    const rawIndex = Math.floor(this.random() * pool.length);
    const boundedIndex = Math.min(pool.length - 1, Math.max(0, rawIndex));
    const waitingId = pool[boundedIndex]!;
    this.waitingQueue.delete(waitingId);
    this.waitingQueue.delete(socketId);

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

  private getCooldownRemainingMs(
    a: string,
    b: string,
    nowMs: number,
  ): number {
    let remaining = 0;

    const entryA = this.lastPartners.get(a);
    if (entryA) {
      if (entryA.untilMs <= nowMs) {
        this.lastPartners.delete(a);
      } else if (entryA.partnerId === b) {
        remaining = Math.max(remaining, entryA.untilMs - nowMs);
      }
    }

    const entryB = this.lastPartners.get(b);
    if (entryB) {
      if (entryB.untilMs <= nowMs) {
        this.lastPartners.delete(b);
      } else if (entryB.partnerId === a) {
        remaining = Math.max(remaining, entryB.untilMs - nowMs);
      }
    }

    return remaining;
  }

  private computeRetryAfterMs(socketId: string): number | undefined {
    const nowMs = this.now();
    let shortest: number | undefined;

    for (const candidateId of this.waitingQueue) {
      if (candidateId === socketId) continue;
      if (!this.connected.has(candidateId) || this.activeRooms.has(candidateId)) {
        continue;
      }
      const remaining = this.getCooldownRemainingMs(
        socketId,
        candidateId,
        nowMs,
      );
      if (remaining > 0) {
        shortest =
          shortest === undefined ? remaining : Math.min(shortest, remaining);
      }
    }

    return shortest;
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
