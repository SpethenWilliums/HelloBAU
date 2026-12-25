"use client";

import { BookOpen, Users } from "lucide-react";
import type { CallStatus } from "@/lib/call";

interface StatusBarProps {
  readonly status: CallStatus;
  readonly onlineCount: number;
  readonly isAudioActive: boolean;
  readonly isSpeakerMuted: boolean;
  readonly onOpenGuide: () => void;
}

const STATUS_META: Record<
  CallStatus,
  {
    readonly label: string;
    readonly dotClass: string;
    readonly pillClass: string;
  }
> = {
  idle: {
    label: "Idle",
    dotClass: "bg-slate-400",
    pillClass: "border-white/10 bg-white/[0.04] text-slate-300",
  },
  connecting: {
    label: "Connecting",
    dotClass: "bg-sky-400 animate-pulse",
    pillClass: "border-sky-400/25 bg-sky-500/10 text-sky-200",
  },
  searching: {
    label: "Searching",
    dotClass: "bg-emerald-400 animate-pulse",
    pillClass: "border-emerald-400/25 bg-emerald-500/10 text-emerald-200",
  },
  in_call: {
    label: "In Call",
    dotClass: "bg-emerald-400",
    pillClass: "border-emerald-400/35 bg-emerald-500/15 text-emerald-200",
  },
  reconnecting: {
    label: "Reconnecting",
    dotClass: "bg-amber-400 animate-pulse",
    pillClass: "border-amber-400/30 bg-amber-500/10 text-amber-200",
  },
  partner_left: {
    label: "Partner Left",
    dotClass: "bg-rose-400/90",
    pillClass: "border-rose-400/25 bg-rose-500/10 text-rose-200",
  },
};

export function StatusBar({
  status,
  onlineCount,
  isAudioActive,
  isSpeakerMuted,
  onOpenGuide,
}: StatusBarProps) {
  const meta = STATUS_META[status];
  const liveWave = isAudioActive && !isSpeakerMuted;

  return (
    <header className="w-full max-w-2xl mx-auto flex flex-wrap items-center justify-between gap-2 sm:gap-3 rounded-2xl border border-white/[0.08] bg-surface/80 px-3.5 py-2.5 sm:px-4 backdrop-blur-md">
      {/* Brand mark */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          aria-hidden="true"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-emerald-400/25 bg-emerald-500/10"
        >
          <span className="flex items-end gap-[2px] h-3.5">
            <span className="w-[2.5px] h-2 rounded-full bg-emerald-400" />
            <span className="w-[2.5px] h-3.5 rounded-full bg-emerald-300" />
            <span className="w-[2.5px] h-2.5 rounded-full bg-emerald-400" />
          </span>
        </div>
        <div className="leading-tight min-w-0">
          <span className="block text-sm font-semibold tracking-tight text-slate-100 truncate">
            Hello BAU
          </span>
          <span className="hidden sm:block text-[10px] tracking-wide text-slate-400">
            Zero-log voice
          </span>
        </div>
      </div>

      {/* Live status indicators & Quick Guide trigger */}
      <div className="flex items-center gap-1.5 sm:gap-2">
        {/* Status pill */}
        <span
          role="status"
          aria-live="polite"
          data-status={status}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${meta.pillClass}`}
        >
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`}
          />
          {meta.label}
        </span>

        {/* Active audio indicator */}
        <span
          title={
            liveWave
              ? "Call audio is active"
              : isAudioActive && isSpeakerMuted
                ? "Speaker is muted"
                : "Audio inactive"
          }
          aria-label={
            liveWave
              ? "Call audio active"
              : isAudioActive && isSpeakerMuted
                ? "Call audio muted"
                : "Call audio inactive"
          }
          className={`inline-flex h-7 items-center gap-[2.5px] rounded-full border px-2 transition-colors ${
            liveWave
              ? "border-emerald-400/30 bg-emerald-500/10"
              : "border-white/[0.08] bg-white/[0.03]"
          }`}
        >
          <span
            aria-hidden="true"
            className={`w-[2px] h-3 rounded-full origin-center ${
              liveWave
                ? "bg-emerald-300 animate-voice-bar-1"
                : "bg-slate-600 scale-y-[0.35]"
            }`}
          />
          <span
            aria-hidden="true"
            className={`w-[2px] h-3 rounded-full origin-center ${
              liveWave
                ? "bg-emerald-400 animate-voice-bar-2"
                : "bg-slate-600 scale-y-[0.55]"
            }`}
          />
          <span
            aria-hidden="true"
            className={`w-[2px] h-3 rounded-full origin-center ${
              liveWave
                ? "bg-emerald-300 animate-voice-bar-3"
                : "bg-slate-600 scale-y-[0.35]"
            }`}
          />
        </span>

        {/* Online user count */}
        <span
          title="Users currently online"
          aria-label={`${onlineCount} online`}
          className="inline-flex h-7 items-center gap-1 rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 text-[11px] font-medium tabular-nums text-slate-300"
        >
          <Users aria-hidden="true" className="h-3.5 w-3.5 text-emerald-400/85" />
          <span>{onlineCount}</span>
        </span>

        {/* Reopen Quick Guide */}
        <button
          type="button"
          onClick={onOpenGuide}
          aria-label="Open Quick Guide"
          title="Quick Guide (বাংলা / English)"
          className="inline-flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 text-xs font-medium text-slate-200 transition hover:border-white/20 hover:bg-white/[0.08] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
        >
          <BookOpen aria-hidden="true" className="h-3.5 w-3.5 text-slate-300" />
          <span className="hidden sm:inline">Guide</span>
        </button>
      </div>
    </header>
  );
}
