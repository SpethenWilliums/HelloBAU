"use client";

import {
  MessageCircle,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { CallStatus } from "@/lib/call";

interface CallControlsProps {
  readonly status: CallStatus;
  readonly isMicMuted: boolean;
  readonly isSpeakerMuted: boolean;
  readonly isBusy: boolean;
  readonly isChatOpen: boolean;
  readonly hasUnreadChat: boolean;
  readonly canChat: boolean;
  readonly onStart: () => void;
  readonly onNext: () => void;
  readonly onFindNew: () => void;
  readonly onLeave: () => void;
  readonly onToggleMic: () => void;
  readonly onToggleSpeaker: () => void;
  readonly onToggleChat: () => void;
}

export function CallControls({
  status,
  isMicMuted,
  isSpeakerMuted,
  isBusy,
  isChatOpen,
  hasUnreadChat,
  canChat,
  onStart,
  onNext,
  onFindNew,
  onLeave,
  onToggleMic,
  onToggleSpeaker,
  onToggleChat,
}: CallControlsProps) {
  const inActiveFlow =
    status === "connecting" ||
    status === "searching" ||
    status === "in_call" ||
    status === "reconnecting";

  return (
    <section
      aria-label="Call controls"
      className="w-full max-w-md mx-auto flex flex-col items-center gap-3 [@media(max-height:540px)]:gap-2"
    >
      {status === "idle" && (
        <div className="flex items-center justify-center gap-3 w-full">
          <button
            type="button"
            onClick={onToggleMic}
            aria-pressed={isMicMuted}
            aria-label={isMicMuted ? "Unmute microphone" : "Mute microphone"}
            className={`inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 ${
              isMicMuted
                ? "border-rose-400/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
                : "border-white/10 bg-surface-elevated text-slate-200 hover:border-white/20 hover:bg-white/[0.08]"
            }`}
          >
            {isMicMuted ? (
              <MicOff aria-hidden="true" className="h-5 w-5" />
            ) : (
              <Mic aria-hidden="true" className="h-5 w-5" />
            )}
          </button>

          <button
            type="button"
            onClick={onStart}
            disabled={isBusy}
            className="inline-flex h-14 flex-1 max-w-xs items-center justify-center gap-2.5 rounded-2xl bg-emerald-500 px-6 text-base font-semibold text-slate-950 shadow-[0_10px_30px_-10px_rgba(16,185,129,0.65)] transition hover:bg-emerald-400 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-obsidian"
          >
            <Phone aria-hidden="true" className="h-5 w-5" />
            Start
          </button>
        </div>
      )}

      {status === "partner_left" && (
        <div className="flex items-center justify-center gap-3 w-full">
          <button
            type="button"
            onClick={onFindNew}
            disabled={isBusy}
            className="inline-flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-5 text-base font-semibold text-slate-950 shadow-[0_10px_30px_-10px_rgba(16,185,129,0.65)] transition hover:bg-emerald-400 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-obsidian"
          >
            <Phone aria-hidden="true" className="h-5 w-5" />
            Find New
          </button>

          <button
            type="button"
            onClick={onLeave}
            className="inline-flex h-14 min-w-[6.5rem] items-center justify-center gap-2 rounded-2xl border border-white/12 bg-surface-elevated px-5 text-sm font-semibold text-slate-200 transition hover:border-rose-400/35 hover:bg-rose-500/15 hover:text-rose-200 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/70"
          >
            <PhoneOff aria-hidden="true" className="h-4.5 w-4.5" />
            Leave
          </button>
        </div>
      )}

      {inActiveFlow && (
        <div className="w-full rounded-3xl border border-white/[0.08] bg-surface/85 p-2 backdrop-blur-md">
          <div className="grid grid-cols-5 gap-1.5">
            {/* Mic Mute / Unmute */}
            <button
              type="button"
              onClick={onToggleMic}
              aria-pressed={isMicMuted}
              aria-label={isMicMuted ? "Unmute microphone" : "Mute microphone"}
              className={`flex min-h-[3.6rem] [@media(max-height:540px)]:min-h-12 flex-col items-center justify-center gap-1 rounded-2xl border px-1 text-[10px] sm:text-[11px] font-medium transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 ${
                isMicMuted
                  ? "border-rose-400/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
                  : "border-white/[0.08] bg-white/[0.04] text-slate-200 hover:border-white/20 hover:bg-white/[0.08]"
              }`}
            >
              {isMicMuted ? (
                <MicOff aria-hidden="true" className="h-4.5 w-4.5" />
              ) : (
                <Mic aria-hidden="true" className="h-4.5 w-4.5" />
              )}
              <span>{isMicMuted ? "Unmute" : "Mute"}</span>
            </button>

            {/* Speaker Mute / Unmute */}
            <button
              type="button"
              onClick={onToggleSpeaker}
              aria-pressed={isSpeakerMuted}
              aria-label={isSpeakerMuted ? "Unmute speaker" : "Mute speaker"}
              className={`flex min-h-[3.6rem] [@media(max-height:540px)]:min-h-12 flex-col items-center justify-center gap-1 rounded-2xl border px-1 text-[10px] sm:text-[11px] font-medium transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 ${
                isSpeakerMuted
                  ? "border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                  : "border-white/[0.08] bg-white/[0.04] text-slate-200 hover:border-white/20 hover:bg-white/[0.08]"
              }`}
            >
              {isSpeakerMuted ? (
                <VolumeX aria-hidden="true" className="h-4.5 w-4.5" />
              ) : (
                <Volume2 aria-hidden="true" className="h-4.5 w-4.5" />
              )}
              <span>{isSpeakerMuted ? "Off" : "Audio"}</span>
            </button>

            {/* Direct P2P Chat */}
            <button
              type="button"
              onClick={onToggleChat}
              disabled={!canChat}
              aria-pressed={isChatOpen}
              aria-label={isChatOpen ? "Close chat" : "Open chat"}
              className={`relative flex min-h-[3.6rem] [@media(max-height:540px)]:min-h-12 flex-col items-center justify-center gap-1 rounded-2xl border px-1 text-[10px] sm:text-[11px] font-medium transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 ${
                isChatOpen
                  ? "border-sky-400/45 bg-sky-500/18 text-sky-200"
                  : "border-white/[0.08] bg-white/[0.04] text-slate-200 hover:border-white/20 hover:bg-white/[0.08]"
              }`}
            >
              <MessageCircle aria-hidden="true" className="h-4.5 w-4.5" />
              <span>Chat</span>
              {hasUnreadChat && !isChatOpen && (
                <span
                  aria-label="Unread message"
                  className="absolute top-1.5 right-2.5 h-2 w-2 rounded-full bg-emerald-400 ring-2 ring-surface"
                />
              )}
            </button>

            {/* Next partner */}
            <button
              type="button"
              onClick={onNext}
              disabled={isBusy}
              aria-label="Next partner"
              className="flex min-h-[3.6rem] [@media(max-height:540px)]:min-h-12 flex-col items-center justify-center gap-1 rounded-2xl border border-emerald-400/30 bg-emerald-500/12 px-1 text-[10px] sm:text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/22 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/80"
            >
              <SkipForward aria-hidden="true" className="h-4.5 w-4.5" />
              <span>Next</span>
            </button>

            {/* Leave call */}
            <button
              type="button"
              onClick={onLeave}
              aria-label="Leave call"
              className="flex min-h-[3.6rem] [@media(max-height:540px)]:min-h-12 flex-col items-center justify-center gap-1 rounded-2xl border border-rose-400/35 bg-rose-500/18 px-1 text-[10px] sm:text-[11px] font-semibold text-rose-100 transition hover:bg-rose-500/30 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/80"
            >
              <PhoneOff aria-hidden="true" className="h-4.5 w-4.5" />
              <span>Leave</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
