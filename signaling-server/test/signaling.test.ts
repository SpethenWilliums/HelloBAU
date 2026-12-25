import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import { io as createClient, type Socket as ClientSocket } from "socket.io-client";
import { loadConfig, parseCorsOrigins } from "../src/config.js";
import { MatchmakingState } from "../src/matchmaking.js";
import {
  createSignalingServer,
  type SignalingServerInstance,
} from "../src/server.js";
import type {
  ClientToServerEvents,
  MatchPayload,
  OnlineCountPayload,
  PartnerLeftPayload,
  ServerIceCandidatePayload,
  ServerOfferAnswerPayload,
  ServerToClientEvents,
  SignalingErrorPayload,
} from "../src/types.js";

type TestClient = ClientSocket<ServerToClientEvents, ClientToServerEvents>;

function onceEvent<K extends keyof ServerToClientEvents>(
  socket: TestClient,
  event: K,
  timeoutMs = 3_000,
): Promise<Parameters<ServerToClientEvents[K]>[0]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, listener as never);
      reject(new Error(`Timed out waiting for event "${String(event)}"`));
    }, timeoutMs);

    const listener = (payload: Parameters<ServerToClientEvents[K]>[0]) => {
      clearTimeout(timer);
      resolve(payload);
    };

    socket.once(event, listener as never);
  });
}

function waitForNoEvent(
  socket: TestClient,
  event: keyof ServerToClientEvents,
  durationMs = 150,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const listener = () => {
      clearTimeout(timer);
      reject(new Error(`Unexpected event "${String(event)}" received`));
    };
    const timer = setTimeout(() => {
      socket.off(event, listener as never);
      resolve();
    }, durationMs);
    socket.once(event, listener as never);
  });
}

async function waitForConnected(socket: TestClient): Promise<void> {
  if (socket.connected) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Socket connection timed out")),
      3_000,
    );
    socket.once("connect", () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once("connect_error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

describe("config.parseCorsOrigins", () => {
  it("uses localhost defaults in development when unset", () => {
    const origins = parseCorsOrigins(undefined, false);
    assert.deepEqual(origins, [
      "http://localhost:3000",
      "http://127.0.0.1:3000",
    ]);
  });

  it("parses, normalizes, and deduplicates comma-separated origins", () => {
    const origins = parseCorsOrigins(
      " https://hellobau.netlify.app/ , http://localhost:3000 , https://hellobau.netlify.app ",
      true,
    );
    assert.deepEqual(origins, [
      "https://hellobau.netlify.app",
      "http://localhost:3000",
    ]);
  });

  it("rejects empty CORS_ORIGINS in production", () => {
    assert.throws(
      () => parseCorsOrigins("", true),
      /CORS_ORIGINS must be set/,
    );
  });

  it("rejects wildcard origin in both development and production", () => {
    assert.throws(() => parseCorsOrigins("*", false), /Wildcard/);
    assert.throws(
      () => parseCorsOrigins("https://hellobau.netlify.app,*", true),
      /Wildcard/,
    );
  });
});

describe("MatchmakingState (unit)", () => {
  it("enqueues first user, prevents duplicates, and pairs FIFO with deterministic roles", () => {
    const state = new MatchmakingState();
    state.connect("a");
    state.connect("b");
    state.connect("c");

    const r1 = state.findPartner("a");
    assert.deepEqual(r1, { type: "queued", position: 1 });

    // Duplicate queue attempt must not duplicate entry or self-pair.
    const r1Dup = state.findPartner("a");
    assert.deepEqual(r1Dup, { type: "already_queued", position: 1 });
    assert.equal(state.queueSize, 1);

    // Second user pairs with first ("a" waits -> responder/polite, "b" arrives -> initiator/impolite).
    const r2 = state.findPartner("b");
    assert.equal(r2.type, "matched");
    if (r2.type === "matched") {
      assert.equal(r2.initiatorId, "b");
      assert.equal(r2.responderId, "a");
      assert.equal(r2.initiatorPayload.role, "initiator");
      assert.equal(r2.initiatorPayload.polite, false);
      assert.equal(r2.responderPayload.role, "responder");
      assert.equal(r2.responderPayload.polite, true);
      assert.equal(r2.initiatorPayload.roomId, r2.responderPayload.roomId);
      assert.equal(r2.initiatorPayload.partnerId, "a");
      assert.equal(r2.responderPayload.partnerId, "b");
    }

    assert.equal(state.queueSize, 0);
    assert.equal(state.activeRoomCount, 1);

    // Third user queues while A & B are talking.
    const r3 = state.findPartner("c");
    assert.deepEqual(r3, { type: "queued", position: 1 });
  });

  it("pairs strictly in FIFO order across queue and next_partner transitions", () => {
    const state = new MatchmakingState();
    state.connect("u1");
    state.connect("u2");
    state.connect("u3");
    state.connect("u4");

    // u1 waits, u2 pairs with u1.
    assert.deepEqual(state.findPartner("u1"), { type: "queued", position: 1 });
    const match1 = state.findPartner("u2");
    assert.equal(match1.type, "matched");
    if (match1.type === "matched") {
      assert.equal(match1.responderId, "u1");
      assert.equal(match1.initiatorId, "u2");
    }

    // u3 waits, u4 pairs with u3.
    assert.deepEqual(state.findPartner("u3"), { type: "queued", position: 1 });
    const match2 = state.findPartner("u4");
    assert.equal(match2.type, "matched");
    if (match2.type === "matched") {
      assert.equal(match2.responderId, "u3");
      assert.equal(match2.initiatorId, "u4");
    }

    // u1 switches first (waits at queue head), then u2 switches and pairs with u1.
    // Verify u1 gets matched before any later waiter (u3).
    const u1Next = state.nextPartner("u1");
    assert.ok(u1Next.leftRoom);
    assert.equal(u1Next.leftRoom.partnerId, "u2");
    assert.deepEqual(u1Next.matchResult, { type: "queued", position: 1 });

    // Simulate u3 leaving its room and waiting behind u1.
    const u3Next = state.nextPartner("u3");
    assert.ok(u3Next.leftRoom);
    assert.equal(u3Next.leftRoom.partnerId, "u4");
    // u3 immediately pairs with u1 (FIFO head), leaving queue empty.
    assert.equal(u3Next.matchResult.type, "matched");
    if (u3Next.matchResult.type === "matched") {
      assert.equal(u3Next.matchResult.responderId, "u1");
      assert.equal(u3Next.matchResult.initiatorId, "u3");
    }
    assert.equal(state.queueSize, 0);
  });

  it("cleans up disconnected users and never pairs stale socket IDs", () => {
    const state = new MatchmakingState();
    state.connect("stale");
    state.connect("fresh");
    state.connect("joiner");

    // stale queues then disconnects abruptly before anyone arrives.
    assert.deepEqual(state.findPartner("stale"), { type: "queued", position: 1 });
    state.disconnect("stale");
    assert.equal(state.queueSize, 0);

    // joiner must NOT be paired with stale; it should wait at position 1.
    assert.deepEqual(state.findPartner("joiner"), { type: "queued", position: 1 });

    // fresh pairs with joiner cleanly.
    const match = state.findPartner("fresh");
    assert.equal(match.type, "matched");
    if (match.type === "matched") {
      assert.equal(match.responderId, "joiner");
      assert.equal(match.initiatorId, "fresh");
    }
    assert.equal(state.onlineCount, 2);
  });

  it("skips a stale socket ID even if injected directly into the queue", () => {
    const state = new MatchmakingState();
    state.connect("fresh");
    state.connect("joiner");

    // Simulate a stale socket that disconnected without cleanup.
    state.connect("ghost");
    assert.deepEqual(state.findPartner("ghost"), { type: "queued", position: 1 });
    // Force stale state by removing from connected set only via private test access.
    (state as unknown as { connected: Set<string> }).connected.delete("ghost");

    // joiner skips ghost and queues at position 1 instead of pairing with ghost.
    assert.deepEqual(state.findPartner("joiner"), { type: "queued", position: 1 });
    const match = state.findPartner("fresh");
    assert.equal(match.type, "matched");
    if (match.type === "matched") {
      assert.equal(match.responderId, "joiner");
      assert.equal(match.initiatorId, "fresh");
    }
  });

  it("rejects relay lookups for mismatched, missing, or non-existent rooms", () => {
    const state = new MatchmakingState();
    state.connect("a");
    state.connect("b");
    state.connect("c");

    state.findPartner("a");
    const match = state.findPartner("b");
    assert.equal(match.type, "matched");
    if (match.type !== "matched") return;

    const { roomId } = match.initiatorPayload;
    assert.equal(state.resolveRelayTarget("a", roomId), "b");
    assert.equal(state.resolveRelayTarget("b", roomId), "a");
    assert.equal(state.resolveRelayTarget("a", "wrong-room"), null);
    assert.equal(state.resolveRelayTarget("c", roomId), null);

    state.leaveCall("a");
    assert.equal(state.resolveRelayTarget("a", roomId), null);
    assert.equal(state.resolveRelayTarget("b", roomId), null);
  });

  it("avoids immediate last-partner re-match when >= 5 online and falls back once expired", () => {
    let clock = 1_000;
    const state = new MatchmakingState({
      lastPartnerCooldownMs: 10_000,
      cooldownMinOnlineUsers: 5,
      now: () => clock,
    });
    // 5 users online -> cooldown enforcement is active.
    state.connect("a");
    state.connect("b");
    state.connect("c");
    state.connect("d");
    state.connect("e");

    // Initial match between a and b.
    assert.equal(state.findPartner("a").type, "queued");
    assert.equal(state.findPartner("b").type, "matched");

    // a switches away from b -> enters queue; b also re-enters queue immediately.
    const nextA = state.nextPartner("a");
    assert.equal(nextA.matchResult.type, "queued");

    const retryB = state.findPartner("b");
    assert.equal(retryB.type, "queued");
    if (retryB.type === "queued") {
      assert.equal(retryB.retryAfterMs, 10_000);
    }
    assert.equal(state.queueSize, 2);

    // If a 3rd user arrives during cooldown, they match immediately (no waiting).
    const matchC = state.findPartner("c");
    assert.equal(matchC.type, "matched");
    assert.equal(state.queueSize, 1);

    // Separate check: expiry fallback pairs them cleanly once cooldown passes.
    const soloState = new MatchmakingState({
      lastPartnerCooldownMs: 10_000,
      cooldownMinOnlineUsers: 2,
      now: () => clock,
    });
    soloState.connect("x");
    soloState.connect("y");
    assert.equal(soloState.findPartner("x").type, "queued");
    assert.equal(soloState.findPartner("y").type, "matched");
    assert.equal(soloState.nextPartner("x").matchResult.type, "queued");
    assert.equal(soloState.findPartner("y").type, "queued");

    clock += 10_001;
    const expiryMatch = soloState.retryQueuedMatch("y");
    assert.equal(expiryMatch.type, "matched");
    if (expiryMatch.type === "matched") {
      assert.equal(expiryMatch.initiatorId, "y");
      assert.equal(expiryMatch.responderId, "x");
    }
  });

  it("pairs immediately with zero idle wait when 4 or fewer users are online", () => {
    const state = new MatchmakingState({
      lastPartnerCooldownMs: 10_000,
      cooldownMinOnlineUsers: 5,
    });
    state.connect("a");
    state.connect("b");
    state.connect("c");
    state.connect("d");

    // Two active calls: a-b and c-d.
    assert.equal(state.findPartner("a").type, "queued");
    assert.equal(state.findPartner("b").type, "matched");
    assert.equal(state.findPartner("c").type, "queued");
    assert.equal(state.findPartner("d").type, "matched");

    // a switches (waits) and b taps Find New while c-d are still busy.
    // Because only 4 users are online, a & b pair immediately with zero idle delay.
    assert.equal(state.nextPartner("a").matchResult.type, "queued");
    const immediateFallback = state.findPartner("b");
    assert.equal(immediateFallback.type, "matched");
    assert.equal(state.queueSize, 0);
    assert.equal(state.activeRoomCount, 2);

    // If a fresh peer IS waiting (e.g., c also freed up), fresh peer wins over last partner.
    assert.equal(state.nextPartner("c").matchResult.type, "queued");
    assert.equal(state.nextPartner("a").matchResult.type, "matched");
  });

  it("picks randomly from the oldest priority pool without exceeding pool size", () => {
    const state = new MatchmakingState({
      randomPoolSize: 2,
      random: () => 0.99, // selects last element of the 2-item priority pool
    });
    state.connect("u1");
    state.connect("u2");
    state.connect("u3");
    state.connect("joiner");

    // Inject 3 waiting peers directly to simulate a busy queue.
    const queue = (state as unknown as { waitingQueue: Set<string> }).waitingQueue;
    queue.add("u1");
    queue.add("u2");
    queue.add("u3");

    const match = state.findPartner("joiner");
    assert.equal(match.type, "matched");
    if (match.type === "matched") {
      // Pool is [u1, u2] (oldest 2); random=0.99 selects u2, leaving u1 and u3 queued.
      assert.equal(match.responderId, "u2");
    }
    assert.equal(state.queueSize, 2);
  });
});

describe("Signaling server (integration)", () => {
  let server: SignalingServerInstance | null = null;
  let baseUrl = "";
  const clients: TestClient[] = [];

  async function startServer(env: NodeJS.ProcessEnv = {}): Promise<void> {
    const config = loadConfig({
      NODE_ENV: "test",
      PORT: "4000",
      CORS_ORIGINS: "https://hellobau.netlify.app,http://localhost:3000",
      ...env,
    });
    server = createSignalingServer(config);
    await new Promise<void>((resolve) => {
      server!.httpServer.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  }

  function connectClient(origin?: string): TestClient {
    const socket: TestClient = createClient(baseUrl, {
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
      ...(origin ? { extraHeaders: { Origin: origin } } : {}),
    });
    clients.push(socket);
    return socket;
  }

  afterEach(async () => {
    for (const client of clients) {
      if (client.connected) {
        client.disconnect();
      }
      client.close();
    }
    clients.length = 0;

    if (server) {
      await server.close();
      server = null;
    }
  });

  it("serves /health with 200 OK and returns 404 for unknown routes", async () => {
    await startServer();

    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get("cache-control"), "no-store");
    assert.deepEqual(await healthRes.json(), { status: "ok" });

    const notFoundRes = await fetch(`${baseUrl}/unknown`);
    assert.equal(notFoundRes.status, 404);
  });

  it("enforces configured CORS allowlist for browser origins", async () => {
    await startServer();

    // Allowed origin succeeds polling CORS handshake.
    const allowedRes = await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling`, {
      headers: { Origin: "https://hellobau.netlify.app" },
    });
    assert.equal(allowedRes.status, 200);
    assert.equal(
      allowedRes.headers.get("access-control-allow-origin"),
      "https://hellobau.netlify.app",
    );

    // Disallowed origin does not receive ACAO header.
    const blockedRes = await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling`, {
      headers: { Origin: "https://evil.example.com" },
    });
    assert.equal(blockedRes.headers.get("access-control-allow-origin"), null);
  });

  it("broadcasts online count, matches peers, relays SDP/ICE strictly, and handles hang_up", async () => {
    await startServer();

    const c1 = connectClient("https://hellobau.netlify.app");
    const c1Count1 = onceEvent(c1, "online_count") as Promise<OnlineCountPayload>;
    await waitForConnected(c1);
    assert.equal((await c1Count1).count, 1);

    const c2 = connectClient("http://localhost:3000");
    const c1Count2 = onceEvent(c1, "online_count") as Promise<OnlineCountPayload>;
    const c2Count2 = onceEvent(c2, "online_count") as Promise<OnlineCountPayload>;
    await waitForConnected(c2);
    assert.equal((await c1Count2).count, 2);
    assert.equal((await c2Count2).count, 2);

    const c3 = connectClient("http://localhost:3000");
    await waitForConnected(c3);

    // Match c1 and c2.
    const c1Queued = onceEvent(c1, "queue_joined");
    c1.emit("find_partner");
    assert.deepEqual(await c1Queued, { position: 1 });

    const c1MatchedP = onceEvent(c1, "matched") as Promise<MatchPayload>;
    const c2MatchedP = onceEvent(c2, "matched") as Promise<MatchPayload>;
    c2.emit("find_partner");
    const [c1Match, c2Match] = await Promise.all([c1MatchedP, c2MatchedP]);

    assert.equal(c1Match.roomId, c2Match.roomId);
    assert.equal(c1Match.role, "responder");
    assert.equal(c1Match.polite, true);
    assert.equal(c2Match.role, "initiator");
    assert.equal(c2Match.polite, false);

    // Valid offer/answer/ICE relay between c2 and c1.
    const offerP = onceEvent(c1, "webrtc_offer") as Promise<ServerOfferAnswerPayload>;
    c2.emit("webrtc_offer", {
      roomId: c2Match.roomId,
      sdp: { type: "offer", sdp: "v=0\r\no=- 123 1 IN IP4 127.0.0.1\r\n" },
    });
    const offer = await offerP;
    assert.equal(offer.roomId, c1Match.roomId);
    assert.equal(offer.from, c2.id);
    assert.equal(offer.sdp.type, "offer");

    const answerP = onceEvent(c2, "webrtc_answer") as Promise<ServerOfferAnswerPayload>;
    c1.emit("webrtc_answer", {
      roomId: c1Match.roomId,
      sdp: { type: "answer", sdp: "v=0\r\no=- 456 1 IN IP4 127.0.0.1\r\n" },
    });
    const answer = await answerP;
    assert.equal(answer.roomId, c2Match.roomId);
    assert.equal(answer.from, c1.id);
    assert.equal(answer.sdp.type, "answer");

    const iceP = onceEvent(c1, "webrtc_ice_candidate") as Promise<ServerIceCandidatePayload>;
    c2.emit("webrtc_ice_candidate", {
      roomId: c2Match.roomId,
      candidate: { candidate: "candidate:1 1 udp 123 127.0.0.1 9000 typ host", sdpMid: "0", sdpMLineIndex: 0 },
    });
    const ice = await iceP;
    assert.equal(ice.roomId, c1Match.roomId);
    assert.equal(ice.from, c2.id);

    // Unauthorized relay from c3 using c1/c2's roomId must be rejected and NOT delivered.
    const c3ErrP = onceEvent(c3, "signaling_error") as Promise<SignalingErrorPayload>;
    const c1NoLeak = waitForNoEvent(c1, "webrtc_offer");
    c3.emit("webrtc_offer", {
      roomId: c1Match.roomId,
      sdp: { type: "offer", sdp: "fake" },
    });
    assert.equal((await c3ErrP).code, "INVALID_ROOM");
    await c1NoLeak;

    // Mismatched roomId from c2 must be rejected.
    const c2ErrP = onceEvent(c2, "signaling_error") as Promise<SignalingErrorPayload>;
    c2.emit("webrtc_ice_candidate", {
      roomId: "wrong-room-id",
      candidate: { candidate: "" },
    });
    assert.equal((await c2ErrP).code, "INVALID_ROOM");

    // Hang up notifies partner and tears down room.
    const c2LeftP = onceEvent(c2, "partner_left") as Promise<PartnerLeftPayload>;
    c1.emit("hang_up");
    assert.deepEqual(await c2LeftP, { roomId: c2Match.roomId, reason: "left" });
    assert.equal(server!.state.activeRoomCount, 0);
  });

  it("handles next_partner and abrupt disconnect cleanly with zero ghost state", async () => {
    await startServer();

    const c1 = connectClient();
    const c2 = connectClient();
    const c3 = connectClient();
    await Promise.all([
      waitForConnected(c1),
      waitForConnected(c2),
      waitForConnected(c3),
    ]);

    c1.emit("find_partner");
    await onceEvent(c1, "queue_joined");

    const m1P = onceEvent(c1, "matched") as Promise<MatchPayload>;
    const m2P = onceEvent(c2, "matched") as Promise<MatchPayload>;
    c2.emit("find_partner");
    const [m1] = await Promise.all([m1P, m2P]);

    // c3 joins queue.
    c3.emit("find_partner");
    await onceEvent(c3, "queue_joined");

    // c1 switches to next partner -> c2 notified ("next"), c1 paired with c3.
    const c2LeftP = onceEvent(c2, "partner_left") as Promise<PartnerLeftPayload>;
    const c1NewMatchP = onceEvent(c1, "matched") as Promise<MatchPayload>;
    const c3NewMatchP = onceEvent(c3, "matched") as Promise<MatchPayload>;
    c1.emit("next_partner");

    const [c2Left, c1NewMatch, c3NewMatch] = await Promise.all([
      c2LeftP,
      c1NewMatchP,
      c3NewMatchP,
    ]);
    assert.deepEqual(c2Left, { roomId: m1.roomId, reason: "next" });
    assert.equal(c1NewMatch.roomId, c3NewMatch.roomId);
    assert.notEqual(c1NewMatch.roomId, m1.roomId);
    assert.equal(server!.state.activeRoomCount, 1);
    assert.equal(server!.state.queueSize, 0);

    // c3 disconnects abruptly -> c1 gets partner_left ("disconnected"), online count drops to 2.
    const c1DisconnectLeftP = onceEvent(c1, "partner_left") as Promise<PartnerLeftPayload>;
    const c1CountDropP = onceEvent(c1, "online_count") as Promise<OnlineCountPayload>;
    c3.disconnect();

    assert.deepEqual(await c1DisconnectLeftP, {
      roomId: c1NewMatch.roomId,
      reason: "disconnected",
    });
    assert.equal((await c1CountDropP).count, 2);
    assert.equal(server!.state.activeRoomCount, 0);
    assert.equal(server!.state.queueSize, 0);
    assert.equal(server!.state.onlineCount, 2);
  });
});
