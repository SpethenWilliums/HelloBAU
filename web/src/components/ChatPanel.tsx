"use client";

import { Lock, SendHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { MAX_CHAT_MESSAGE_LENGTH, type ChatMessage } from "@/lib/webrtc";

interface ChatPanelProps {
  readonly isOpen: boolean;
  readonly isChannelOpen: boolean;
  readonly messages: readonly ChatMessage[];
  readonly isPartnerTyping: boolean;
  readonly onSend: (text: string) => boolean;
  readonly onTyping: (isTyping: boolean) => void;
  readonly onClose: () => void;
}

function formatTime(timestampMs: number): string {
  try {
    return new Date(timestampMs).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function ChatPanel({
  isOpen,
  isChannelOpen,
  messages,
  isPartnerTyping,
  onSend,
  onTyping,
  onClose,
}: ChatPanelProps) {
  const [draft, setDraft] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasTypingSentRef = useRef(false);

  // Clear draft when chat closes or channel resets on partner switch.
  useEffect(() => {
    if (!isChannelOpen) {
      setDraft("");
      wasTypingSentRef.current = false;
      if (typingTimerRef.current !== null) {
        clearTimeout(typingTimerRef.current);
        typingTimerRef.current = null;
      }
    }
  }, [isChannelOpen]);

  // Close with Escape without ending the call.
  useEffect(() => {
    if (!isOpen) return;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, onClose]);

  // Focus input lightly on desktop and auto-scroll on new messages.
  useEffect(() => {
    if (!isOpen) return;
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [isOpen, messages.length, isPartnerTyping]);

  useEffect(() => {
    return () => {
      if (typingTimerRef.current !== null) {
        clearTimeout(typingTimerRef.current);
      }
    };
  }, []);

  if (!isOpen) return null;

  const stopTypingSignal = (): void => {
    if (typingTimerRef.current !== null) {
      clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
    }
    if (wasTypingSentRef.current) {
      wasTypingSentRef.current = false;
      onTyping(false);
    }
  };

  const handleChange = (value: string): void => {
    setDraft(value);

    if (!isChannelOpen) return;

    const hasText = value.trim().length > 0;
    if (hasText && !wasTypingSentRef.current) {
      wasTypingSentRef.current = true;
      onTyping(true);
    }

    if (typingTimerRef.current !== null) {
      clearTimeout(typingTimerRef.current);
    }

    if (hasText) {
      typingTimerRef.current = setTimeout(() => {
        typingTimerRef.current = null;
        if (wasTypingSentRef.current) {
          wasTypingSentRef.current = false;
          onTyping(false);
        }
      }, 1_600);
    } else {
      stopTypingSignal();
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!isChannelOpen) return;
    const trimmed = draft.trim();
    if (!trimmed) return;

    const sent = onSend(trimmed);
    if (sent) {
      setDraft("");
      stopTypingSignal();
      inputRef.current?.focus();
    }
  };

  return (
    <aside
      role="dialog"
      aria-label="Direct encrypted chat"
      className="fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-md sm:inset-x-auto sm:right-5 sm:bottom-5 sm:w-[23rem] max-h-[62dvh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-white/12 bg-surface/95 backdrop-blur-xl shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-sm font-semibold text-slate-100 truncate">
            Direct Chat
          </h2>
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium whitespace-nowrap ${
              isChannelOpen
                ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-300"
                : "border-white/10 bg-white/[0.04] text-slate-400"
            }`}
          >
            <Lock aria-hidden="true" className="h-2.5 w-2.5" />
            {isChannelOpen ? "P2P · Zero-log" : "Connecting…"}
          </span>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close chat"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-slate-300 transition hover:bg-white/[0.1] hover:text-white active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>

      {/* Messages */}
      <div className="flex-1 min-h-[11rem] overflow-y-auto px-3.5 py-3 space-y-2.5">
        {messages.length === 0 ? (
          <div className="h-full min-h-[9rem] flex flex-col items-center justify-center text-center gap-1 px-4">
            <p className="text-xs font-medium text-slate-300">
              Say hello — messages vanish when the call ends.
            </p>
            <p lang="bn" className="text-[11px] text-slate-500">
              কল শেষ হলেই চ্যাট সাথে সাথে মুছে যাবে।
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = msg.sender === "me";
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isMine ? "items-end" : "items-start"}`}
              >
                <div
                  className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-[13px] leading-relaxed break-words whitespace-pre-wrap ${
                    isMine
                      ? "bg-emerald-500/20 border border-emerald-400/30 text-emerald-50 rounded-br-sm"
                      : "bg-surface-elevated border border-white/[0.08] text-slate-100 rounded-bl-sm"
                  }`}
                >
                  {msg.text}
                </div>
                <span className="mt-0.5 px-1 text-[10px] tabular-nums text-slate-500">
                  {formatTime(msg.sentAt)}
                </span>
              </div>
            );
          })
        )}

        {isPartnerTyping && (
          <div className="flex items-center gap-1.5 px-1 text-[11px] text-slate-400">
            <span className="inline-flex gap-0.5" aria-hidden="true">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400/80 animate-pulse" />
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400/60 animate-pulse [animation-delay:150ms]" />
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400/40 animate-pulse [animation-delay:300ms]" />
            </span>
            <span>Partner is typing…</span>
          </div>
        )}

        <div ref={endRef} />
      </div>

      {/* Input */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 border-t border-white/[0.08] bg-surface px-3 py-2.5"
      >
        <input
          ref={inputRef}
          type="text"
          value={draft}
          onChange={(e) => handleChange(e.target.value)}
          disabled={!isChannelOpen}
          maxLength={MAX_CHAT_MESSAGE_LENGTH}
          placeholder={
            isChannelOpen
              ? "Type a message…"
              : "Waiting for encrypted chat channel…"
          }
          aria-label="Type a message"
          autoComplete="off"
          className="h-10 flex-1 min-w-0 rounded-xl border border-white/10 bg-surface-elevated px-3 text-sm text-slate-100 placeholder:text-slate-500 transition focus:border-emerald-400/50 focus:outline-none focus:ring-2 focus:ring-emerald-400/20 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={!isChannelOpen || draft.trim().length === 0}
          aria-label="Send message"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
        >
          <SendHorizontal aria-hidden="true" className="h-4.5 w-4.5" />
        </button>
      </form>
    </aside>
  );
}
