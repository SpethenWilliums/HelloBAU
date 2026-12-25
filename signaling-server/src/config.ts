export interface ServerConfig {
  readonly nodeEnv: string;
  readonly isProduction: boolean;
  readonly port: number;
  readonly corsOrigins: readonly string[];
  readonly maxHttpBufferSize: number;
  readonly pingTimeoutMs: number;
  readonly pingIntervalMs: number;
}

const DEFAULT_DEV_ORIGINS = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
] as const;

const DEFAULT_PORT = 4000;
const MAX_HTTP_BUFFER_SIZE = 64 * 1024; // 64 KB cap to protect against oversized payloads
const PING_TIMEOUT_MS = 20_000;
const PING_INTERVAL_MS = 25_000;

function parsePort(rawPort: string | undefined): number {
  if (!rawPort || rawPort.trim() === "") {
    return DEFAULT_PORT;
  }

  const parsed = Number(rawPort.trim());
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) {
    throw new Error(
      `Invalid PORT value "${rawPort}". Expected an integer between 1 and 65535.`,
    );
  }

  return parsed;
}

function normalizeOrigin(rawOrigin: string): string {
  const trimmed = rawOrigin.trim();

  if (trimmed === "*") {
    throw new Error(
      'Wildcard "*" is not allowed in CORS_ORIGINS. Specify explicit origins.',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid origin URL in CORS_ORIGINS: "${trimmed}".`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Unsupported origin protocol in CORS_ORIGINS: "${trimmed}". Only http and https are allowed.`,
    );
  }

  return parsed.origin;
}

export function parseCorsOrigins(
  rawOrigins: string | undefined,
  isProduction: boolean,
): readonly string[] {
  const entries = (rawOrigins ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (entries.length === 0) {
    if (isProduction) {
      throw new Error(
        "CORS_ORIGINS must be set to one or more explicit origins in production.",
      );
    }
    return [...DEFAULT_DEV_ORIGINS];
  }

  const unique = new Set<string>();
  for (const entry of entries) {
    unique.add(normalizeOrigin(entry));
  }

  return Array.from(unique);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const nodeEnv = env.NODE_ENV?.trim() || "development";
  const isProduction = nodeEnv === "production";
  const port = parsePort(env.PORT);
  const corsOrigins = parseCorsOrigins(env.CORS_ORIGINS, isProduction);

  return {
    nodeEnv,
    isProduction,
    port,
    corsOrigins,
    maxHttpBufferSize: MAX_HTTP_BUFFER_SIZE,
    pingTimeoutMs: PING_TIMEOUT_MS,
    pingIntervalMs: PING_INTERVAL_MS,
  };
}
