import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Server as SocketIOServer } from "socket.io";
import type { ServerConfig } from "./config.js";
import { MatchmakingState, type FindPartnerResult } from "./matchmaking.js";
import {
  isValidIceCandidatePayload,
  isValidOfferAnswerPayload,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from "./types.js";

export interface SignalingServerInstance {
  readonly httpServer: ReturnType<typeof createServer>;
  readonly io: SocketIOServer<ClientToServerEvents, ServerToClientEvents>;
  readonly state: MatchmakingState;
  close(): Promise<void>;
}

function handleHttpRequest(req: IncomingMessage, res: ServerResponse): void {
  const method = req.method ?? "GET";
  const path = (req.url ?? "/").split("?")[0];

  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");

  if (path === "/health" && (method === "GET" || method === "HEAD")) {
    const body = JSON.stringify({ status: "ok" });
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": Buffer.byteLength(body),
    });
    res.end(method === "HEAD" ? undefined : body);
    return;
  }

  const body = JSON.stringify({ error: "Not found" });
  res.writeHead(404, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(method === "HEAD" ? undefined : body);
}

export function createSignalingServer(
  config: ServerConfig,
): SignalingServerInstance {
  const allowedOrigins = new Set(config.corsOrigins);
  const state = new MatchmakingState();
  const cooldownTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const httpServer = createServer(handleHttpRequest);

  const clearCooldownTimer = (socketId: string): void => {
    const timer = cooldownTimers.get(socketId);
    if (timer) {
      clearTimeout(timer);
      cooldownTimers.delete(socketId);
    }
  };

  const scheduleCooldownRetry = (socketId: string, delayMs: number): void => {
    clearCooldownTimer(socketId);
    const timer = setTimeout(() => {
      cooldownTimers.delete(socketId);
      const retryResult = state.retryQueuedMatch(socketId);
      emitMatchResult(socketId, retryResult);
    }, Math.max(50, delayMs + 25));
    cooldownTimers.set(socketId, timer);
  };

  const io = new SocketIOServer<ClientToServerEvents, ServerToClientEvents>(
    httpServer,
    {
      serveClient: false,
      maxHttpBufferSize: config.maxHttpBufferSize,
      pingTimeout: config.pingTimeoutMs,
      pingInterval: config.pingIntervalMs,
      transports: ["websocket", "polling"],
      cors: {
        origin: (origin, callback) => {
          // Non-browser clients (e.g., health checks or CLI tests) omit Origin.
          // Browser requests must strictly match the configured allowlist.
          if (!origin || allowedOrigins.has(origin)) {
            callback(null, true);
            return;
          }
          callback(new Error("Origin not allowed by CORS"));
        },
        methods: ["GET", "POST"],
        credentials: true,
      },
    },
  );

  const broadcastOnlineCount = (): void => {
    io.emit("online_count", { count: state.onlineCount });
  };

  const emitMatchResult = (socketId: string, result: FindPartnerResult): void => {
    switch (result.type) {
      case "matched": {
        clearCooldownTimer(result.initiatorId);
        clearCooldownTimer(result.responderId);
        io.to(result.initiatorId).emit("matched", result.initiatorPayload);
        io.to(result.responderId).emit("matched", result.responderPayload);
        break;
      }
      case "queued":
      case "already_queued": {
        io.to(socketId).emit("queue_joined", { position: result.position });
        if (result.retryAfterMs !== undefined) {
          scheduleCooldownRetry(socketId, result.retryAfterMs);
        } else {
          clearCooldownTimer(socketId);
        }
        break;
      }
      case "already_in_room": {
        clearCooldownTimer(socketId);
        io.to(socketId).emit("signaling_error", {
          code: "ALREADY_IN_ROOM",
          message: "Already in an active call. Leave or switch partners first.",
        });
        break;
      }
      case "ignored":
        break;
    }
  };

  io.on("connection", (socket) => {
    state.connect(socket.id);
    broadcastOnlineCount();

    socket.on("find_partner", () => {
      const result = state.findPartner(socket.id);
      emitMatchResult(socket.id, result);
    });

    socket.on("leave_queue", () => {
      clearCooldownTimer(socket.id);
      if (state.leaveQueue(socket.id)) {
        socket.emit("queue_left");
      }
    });

    socket.on("hang_up", () => {
      clearCooldownTimer(socket.id);
      const { leftQueue, leftRoom } = state.leaveCall(socket.id);
      if (leftQueue) {
        socket.emit("queue_left");
      }
      if (leftRoom) {
        io.to(leftRoom.partnerId).emit("partner_left", {
          roomId: leftRoom.roomId,
          reason: "left",
        });
      }
    });

    socket.on("next_partner", () => {
      const { leftRoom, matchResult } = state.nextPartner(socket.id);
      if (leftRoom) {
        io.to(leftRoom.partnerId).emit("partner_left", {
          roomId: leftRoom.roomId,
          reason: "next",
        });
      }
      emitMatchResult(socket.id, matchResult);
    });

    socket.on("webrtc_offer", (payload) => {
      if (!isValidOfferAnswerPayload(payload, "offer")) {
        socket.emit("signaling_error", {
          code: "INVALID_PAYLOAD",
          message: "Malformed WebRTC offer payload.",
        });
        return;
      }

      const partnerId = state.resolveRelayTarget(socket.id, payload.roomId);
      if (!partnerId) {
        socket.emit("signaling_error", {
          code: "INVALID_ROOM",
          message: "No active matching room for offer relay.",
        });
        return;
      }

      io.to(partnerId).emit("webrtc_offer", {
        roomId: payload.roomId,
        from: socket.id,
        sdp: payload.sdp,
      });
    });

    socket.on("webrtc_answer", (payload) => {
      if (!isValidOfferAnswerPayload(payload, "answer")) {
        socket.emit("signaling_error", {
          code: "INVALID_PAYLOAD",
          message: "Malformed WebRTC answer payload.",
        });
        return;
      }

      const partnerId = state.resolveRelayTarget(socket.id, payload.roomId);
      if (!partnerId) {
        socket.emit("signaling_error", {
          code: "INVALID_ROOM",
          message: "No active matching room for answer relay.",
        });
        return;
      }

      io.to(partnerId).emit("webrtc_answer", {
        roomId: payload.roomId,
        from: socket.id,
        sdp: payload.sdp,
      });
    });

    socket.on("webrtc_ice_candidate", (payload) => {
      if (!isValidIceCandidatePayload(payload)) {
        socket.emit("signaling_error", {
          code: "INVALID_PAYLOAD",
          message: "Malformed ICE candidate payload.",
        });
        return;
      }

      const partnerId = state.resolveRelayTarget(socket.id, payload.roomId);
      if (!partnerId) {
        socket.emit("signaling_error", {
          code: "INVALID_ROOM",
          message: "No active matching room for ICE candidate relay.",
        });
        return;
      }

      io.to(partnerId).emit("webrtc_ice_candidate", {
        roomId: payload.roomId,
        from: socket.id,
        candidate: payload.candidate,
      });
    });

    socket.on("disconnect", () => {
      clearCooldownTimer(socket.id);
      const { leftRoom } = state.disconnect(socket.id);
      if (leftRoom) {
        io.to(leftRoom.partnerId).emit("partner_left", {
          roomId: leftRoom.roomId,
          reason: "disconnected",
        });
      }
      broadcastOnlineCount();
    });
  });

  const close = async (): Promise<void> => {
    for (const timer of cooldownTimers.values()) {
      clearTimeout(timer);
    }
    cooldownTimers.clear();
    await new Promise<void>((resolve, reject) => {
      io.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      });
    });
  };

  return { httpServer, io, state, close };
}
