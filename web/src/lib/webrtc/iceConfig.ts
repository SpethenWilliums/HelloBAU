/**
 * ICE (STUN/TURN) server configuration builder.
 * Defaults to public STUN servers when no custom env vars are provided,
 * and supports optional TURN relay credentials via NEXT_PUBLIC_* variables.
 */

export const GOOGLE_FALLBACK_STUN_URLS: readonly string[] = [
  "stun:stun.l.google.com:19302",
  "stun:stun1.l.google.com:19302",
  "stun:stun2.l.google.com:19302",
];

export const DEFAULT_STUN_SERVERS: readonly RTCIceServer[] = [
  {
    urls: [...GOOGLE_FALLBACK_STUN_URLS],
  },
  {
    urls: "stun:stun.cloudflare.com:3478",
  },
];

export interface IceEnvInput {
  readonly stunUrls?: string | undefined;
  readonly turnUrls?: string | undefined;
  readonly turnUsername?: string | undefined;
  readonly turnCredential?: string | undefined;
}

const DEFAULT_ICE_CANDIDATE_POOL_SIZE = 4;

function parseUrlList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function validateUrls(
  urls: readonly string[],
  allowedSchemes: readonly string[],
  label: string,
): string[] {
  const unique = new Set<string>();

  for (const url of urls) {
    const lower = url.toLowerCase();
    const hasAllowedScheme = allowedSchemes.some((scheme) =>
      lower.startsWith(`${scheme}:`),
    );

    if (!hasAllowedScheme) {
      throw new Error(
        `Invalid ${label} URL "${url}". Expected scheme: ${allowedSchemes.join(" or ")}.`,
      );
    }

    unique.add(url);
  }

  return Array.from(unique);
}

/**
 * Reads Next.js public ICE environment variables using static property access
 * so the Next.js bundler can inline them into client builds.
 */
export function readNextPublicIceEnv(): IceEnvInput {
  if (typeof process === "undefined" || !process.env) {
    return {};
  }

  return {
    stunUrls: process.env.NEXT_PUBLIC_STUN_URLS,
    turnUrls:
      process.env.NEXT_PUBLIC_TURN_URLS ?? process.env.NEXT_PUBLIC_TURN_URL,
    turnUsername: process.env.NEXT_PUBLIC_TURN_USERNAME,
    turnCredential: process.env.NEXT_PUBLIC_TURN_CREDENTIAL,
  };
}

export function buildIceServerConfig(
  env: IceEnvInput = readNextPublicIceEnv(),
): RTCConfiguration {
  const iceServers: RTCIceServer[] = [];

  const parsedStunUrls = validateUrls(
    parseUrlList(env.stunUrls),
    ["stun", "stuns"],
    "STUN",
  );

  if (parsedStunUrls.length > 0) {
    iceServers.push({
      urls:
        parsedStunUrls.length === 1 ? parsedStunUrls[0]! : parsedStunUrls,
    });

    // Always keep Google's public STUN servers as a fallback if not already listed.
    const existingStun = new Set(parsedStunUrls.map((u) => u.toLowerCase()));
    const fallbackUrls = GOOGLE_FALLBACK_STUN_URLS.filter(
      (u) => !existingStun.has(u.toLowerCase()),
    );
    if (fallbackUrls.length > 0) {
      iceServers.push({ urls: fallbackUrls });
    }
  } else {
    for (const server of DEFAULT_STUN_SERVERS) {
      iceServers.push({
        urls: Array.isArray(server.urls) ? [...server.urls] : server.urls,
      });
    }
  }

  const parsedTurnUrls = validateUrls(
    parseUrlList(env.turnUrls),
    ["turn", "turns"],
    "TURN",
  );

  if (parsedTurnUrls.length > 0) {
    const username = env.turnUsername?.trim();
    const credential = env.turnCredential?.trim();
    const turnServer: RTCIceServer = {
      urls:
        parsedTurnUrls.length === 1 ? parsedTurnUrls[0]! : parsedTurnUrls,
      ...(username ? { username } : {}),
      ...(credential ? { credential } : {}),
    };
    iceServers.push(turnServer);
  }

  return {
    iceServers,
    iceCandidatePoolSize: DEFAULT_ICE_CANDIDATE_POOL_SIZE,
  };
}
