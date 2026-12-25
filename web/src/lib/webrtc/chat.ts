/**
 * Strictly ephemeral, client-side WebRTC DataChannel chat protocol.
 * Messages travel peer-to-peer over the DTLS-encrypted SCTP channel
 * and are never sent to the signaling server or stored on disk.
 */

export const CHAT_DATA_CHANNEL_LABEL = "chat";
export const MAX_CHAT_MESSAGE_LENGTH = 500;
export const MAX_CHAT_MESSAGES = 100;
export const MAX_CHAT_WIRE_LENGTH = 4_096;

export interface ChatMessage {
  readonly id: string;
  readonly sender: "me" | "partner";
  readonly text: string;
  readonly sentAt: number;
}

export type DataChannelWirePayload =
  | {
      readonly type: "chat";
      readonly id: string;
      readonly text: string;
      readonly sentAt: number;
    }
  | {
      readonly type: "typing";
      readonly isTyping: boolean;
    };

export function createChatId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeChatText(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return trimmed.slice(0, MAX_CHAT_MESSAGE_LENGTH);
}

export function createOutgoingChatMessage(
  rawText: string,
  nowMs = Date.now(),
): { readonly message: ChatMessage; readonly wire: DataChannelWirePayload } | null {
  const text = normalizeChatText(rawText);
  if (!text) {
    return null;
  }

  const id = createChatId();
  return {
    message: {
      id,
      sender: "me",
      text,
      sentAt: nowMs,
    },
    wire: {
      type: "chat",
      id,
      text,
      sentAt: nowMs,
    },
  };
}

export function parseDataChannelPayload(
  rawData: unknown,
): DataChannelWirePayload | null {
  if (typeof rawData !== "string" || rawData.length === 0) {
    return null;
  }
  if (rawData.length > MAX_CHAT_WIRE_LENGTH) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawData);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;

  if (record.type === "typing") {
    if (typeof record.isTyping !== "boolean") {
      return null;
    }
    return {
      type: "typing",
      isTyping: record.isTyping,
    };
  }

  if (record.type === "chat") {
    if (typeof record.id !== "string" || record.id.length === 0 || record.id.length > 128) {
      return null;
    }
    if (typeof record.text !== "string") {
      return null;
    }
    const text = normalizeChatText(record.text);
    if (!text) {
      return null;
    }
    const sentAt =
      typeof record.sentAt === "number" && Number.isFinite(record.sentAt)
        ? record.sentAt
        : Date.now();

    return {
      type: "chat",
      id: record.id,
      text,
      sentAt,
    };
  }

  return null;
}
