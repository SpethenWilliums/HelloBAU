import {
  io,
  type ManagerOptions,
  type Socket,
  type SocketOptions,
} from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "./types";

export type TypedSignalingSocket = Socket<
  ServerToClientEvents,
  ClientToServerEvents
>;

const DEFAULT_DEV_SIGNALING_URL = "http://localhost:4000";

/**
 * Resolves the signaling server base URL from `NEXT_PUBLIC_SIGNALING_URL`.
 * Uses static property access so Next.js can inline it in client bundles.
 */
export function resolveSignalingUrl(
  overrideUrl?: string,
  env?: { readonly signalingUrl?: string | undefined; readonly isProduction?: boolean | undefined },
): string {
  const isProduction =
    env?.isProduction ??
    (typeof process !== "undefined" &&
      process.env?.NODE_ENV === "production");

  const raw =
    overrideUrl ??
    env?.signalingUrl ??
    (typeof process !== "undefined"
      ? process.env?.NEXT_PUBLIC_SIGNALING_URL
      : undefined);

  const trimmed = raw?.trim() ?? "";

  if (!trimmed) {
    if (isProduction) {
      throw new Error(
        "NEXT_PUBLIC_SIGNALING_URL must be configured in production.",
      );
    }
    return DEFAULT_DEV_SIGNALING_URL;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid signaling server URL: "${trimmed}".`);
  }

  if (
    parsed.protocol !== "http:" &&
    parsed.protocol !== "https:" &&
    parsed.protocol !== "ws:" &&
    parsed.protocol !== "wss:"
  ) {
    throw new Error(
      `Unsupported signaling URL protocol: "${parsed.protocol}". Expected http, https, ws, or wss.`,
    );
  }

  return trimmed.replace(/\/+$/, "");
}

/**
 * Creates a typed Socket.io client configured with `autoConnect: false`
 * so no background connection opens until the user starts a session
 * (or the caller explicitly connects for live presence).
 */
export function createSignalingSocket(
  url: string,
  options?: Partial<ManagerOptions & SocketOptions>,
): TypedSignalingSocket {
  return io(url, {
    autoConnect: false,
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 1_000,
    reconnectionDelayMax: 8_000,
    timeout: 20_000,
    ...options,
  });
}
