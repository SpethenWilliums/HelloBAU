"use client";

import {
  AlertCircle,
  Loader2,
  Mic,
  MicOff,
  Radio,
  RefreshCw,
  ShieldCheck,
  UserMinus,
  Volume2,
  X,
} from "lucide-react";
import type { CallError, CallStatus } from "@/lib/call";
import type { PartnerLeaveReason } from "@/lib/signaling/types";
import type { EncryptionState } from "@/lib/webrtc";

interface CallStageProps {
  readonly status: CallStatus;
  readonly queuePosition: number | null;
  readonly partnerLeaveReason: PartnerLeaveReason | null;
  readonly isMicMuted: boolean;
  readonly isSpeakerMuted: boolean;
  readonly encryptionState: EncryptionState;
  readonly isAutoplayBlocked: boolean;
  readonly error: CallError | null;
  readonly onUnlockAudio: () => void;
  readonly onClearError: () => void;
}

function getPartnerLeftCopy(reason: PartnerLeaveReason | null): {
  title: string;
  subtitle: string;
} {
  switch (reason) {
    case "next":
      return {
        title: "Partner switched",
        subtitle: "They moved to another call. Ready when you are.",
      };
    case "disconnected":
      return {
        title: "Partner disconnected",
        subtitle: "The connection dropped. Tap Find New to talk to someone else.",
      };
    case "left":
    default:
      return {
        title: "Partner left the call",
        subtitle: "This call has ended cleanly with nothing saved.",
      };
  }
}

export function CallStage({
  status,
  queuePosition,
  partnerLeaveReason,
  isMicMuted,
  isSpeakerMuted,
  encryptionState,
  isAutoplayBlocked,
  error,
  onUnlockAudio,
  onClearError,
}: CallStageProps) {
  const leftCopy = getPartnerLeftCopy(partnerLeaveReason);

  const stageCopy = (() => {
    switch (status) {
      case "idle":
        return {
          title: "Ready to talk",
          subtitle: "Anonymous 1-to-1 direct voice calling. No login, zero logs.",
        };
      case "connecting":
        return {
          title: "Connecting…",
          subtitle: "Preparing your microphone and establishing a private audio link.",
        };
      case "searching":
        return {
          title: "Searching for a partner…",
          subtitle:
            queuePosition && queuePosition > 1
              ? `Waiting in queue (position ${queuePosition}). Please stay on this tab.`
              : "Matching you with the next available person online.",
        };
      case "in_call":
        return {
          title: "Connected",
          subtitle: isMicMuted
            ? "Your microphone is muted. You can still listen."
            : "You are in a live 1-to-1 voice call.",
        };
      case "reconnecting":
        return {
          title: "Reconnecting…",
          subtitle: "Hold on while we try to restore your audio connection.",
        };
      case "partner_left":
        return leftCopy;
    }
  })();

  return (
    <main className="flex-1 w-full max-w-lg mx-auto flex flex-col items-center justify-center gap-5 sm:gap-7 py-4 sm:py-6 [@media(max-height:540px)]:gap-3 [@media(max-height:540px)]:py-2">
      {/* Visual voice orb */}
      <div className="relative flex items-center justify-center h-36 w-36 sm:h-44 sm:w-44 [@media(max-height:540px)]:h-24 [@media(max-height:540px)]:w-24">
        {/* Ambient rings by state */}
        {status === "searching" && (
          <>
            <span
              aria-hidden="true"
              className="absolute inset-0 rounded-full border border-emerald-400/35 animate-radar-1"
            />
            <span
              aria-hidden="true"
              className="absolute inset-0 rounded-full border border-emerald-400/25 animate-radar-2"
            />
          </>
        )}

        {status === "in_call" && (
          <span
            aria-hidden="true"
            className="absolute -inset-2 rounded-full bg-emerald-500/15 blur-2xl animate-calm-breathe"
          />
        )}

        {status === "reconnecting" && (
          <span
            aria-hidden="true"
            className="absolute -inset-1.5 rounded-full bg-amber-500/15 blur-xl animate-calm-breathe"
          />
        )}

        {status === "connecting" && (
          <span
            aria-hidden="true"
            className="absolute -inset-1 rounded-full bg-sky-500/15 blur-xl animate-calm-breathe"
          />
        )}

        {/* Outer ring */}
        <div
          className={`relative flex h-full w-full items-center justify-center rounded-full border transition-colors duration-300 ${
            status === "in_call"
              ? "border-emerald-400/45 bg-emerald-500/10 shadow-[0_0_50px_-12px_rgba(16,185,129,0.45)]"
              : status === "searching"
                ? "border-emerald-400/30 bg-emerald-500/[0.06]"
                : status === "connecting"
                  ? "border-sky-400/35 bg-sky-500/[0.07]"
                  : status === "reconnecting"
                    ? "border-amber-400/40 bg-amber-500/[0.08]"
                    : status === "partner_left"
                      ? "border-rose-400/25 bg-rose-500/[0.05]"
                      : "border-white/10 bg-surface-elevated/70"
          }`}
        >
          {/* Inner core */}
          <div
            className={`flex h-24 w-24 sm:h-28 sm:w-28 [@media(max-height:540px)]:h-16 [@media(max-height:540px)]:w-16 items-center justify-center rounded-full border transition-colors duration-300 ${
              status === "in_call"
                ? "border-emerald-300/35 bg-emerald-500/15 text-emerald-200"
                : status === "searching"
                  ? "border-emerald-400/25 bg-surface/90 text-emerald-300"
                  : status === "connecting"
                    ? "border-sky-400/25 bg-surface/90 text-sky-300"
                    : status === "reconnecting"
                      ? "border-amber-400/30 bg-surface/90 text-amber-300"
                      : status === "partner_left"
                        ? "border-rose-400/20 bg-surface/90 text-rose-300"
                        : "border-white/10 bg-surface/90 text-slate-300"
            }`}
          >
            {status === "idle" &&
              (isMicMuted ? (
                <MicOff aria-hidden="true" className="h-9 w-9 sm:h-10 sm:w-10 [@media(max-height:540px)]:h-6 [@media(max-height:540px)]:w-6 text-rose-300" />
              ) : (
                <Mic aria-hidden="true" className="h-9 w-9 sm:h-10 sm:w-10 [@media(max-height:540px)]:h-6 [@media(max-height:540px)]:w-6" />
              ))}

            {status === "connecting" && (
              <Loader2 aria-hidden="true" className="h-9 w-9 sm:h-10 sm:w-10 [@media(max-height:540px)]:h-6 [@media(max-height:540px)]:w-6 animate-spin" />
            )}

            {status === "searching" && (
              <Radio aria-hidden="true" className="h-9 w-9 sm:h-10 sm:w-10 [@media(max-height:540px)]:h-6 [@media(max-height:540px)]:w-6" />
            )}

            {status === "in_call" && (
              <div
                aria-hidden="true"
                className="flex items-center justify-center gap-1.5 h-10 [@media(max-height:540px)]:h-6"
              >
                <span
                  className={`w-1.5 h-9 [@media(max-height:540px)]:h-6 rounded-full origin-center ${
                    isSpeakerMuted
                      ? "bg-slate-500 scale-y-[0.35]"
                      : "bg-emerald-300 animate-voice-bar-1"
                  }`}
                />
                <span
                  className={`w-1.5 h-9 [@media(max-height:540px)]:h-6 rounded-full origin-center ${
                    isSpeakerMuted
                      ? "bg-slate-500 scale-y-[0.55]"
                      : "bg-emerald-400 animate-voice-bar-2"
                  }`}
                />
                <span
                  className={`w-1.5 h-9 [@media(max-height:540px)]:h-6 rounded-full origin-center ${
                    isSpeakerMuted
                      ? "bg-slate-500 scale-y-[0.45]"
                      : "bg-emerald-300 animate-voice-bar-4"
                  }`}
                />
                <span
                  className={`w-1.5 h-9 [@media(max-height:540px)]:h-6 rounded-full origin-center ${
                    isSpeakerMuted
                      ? "bg-slate-500 scale-y-[0.35]"
                      : "bg-emerald-400 animate-voice-bar-3"
                  }`}
                />
              </div>
            )}

            {status === "reconnecting" && (
              <RefreshCw aria-hidden="true" className="h-8 w-8 sm:h-9 sm:w-9 [@media(max-height:540px)]:h-6 [@media(max-height:540px)]:w-6 animate-spin" />
            )}

            {status === "partner_left" && (
              <UserMinus aria-hidden="true" className="h-9 w-9 sm:h-10 sm:w-10 [@media(max-height:540px)]:h-6 [@media(max-height:540px)]:w-6" />
            )}
          </div>
        </div>
      </div>

      {/* Stage copy */}
      <div className="text-center space-y-1.5 px-2 max-w-md">
        <h1 className="text-xl sm:text-2xl [@media(max-height:540px)]:text-lg font-semibold tracking-tight text-slate-100">
          {stageCopy.title}
        </h1>
        <p className="text-sm [@media(max-height:540px)]:text-xs leading-relaxed text-slate-400">
          {stageCopy.subtitle}
        </p>

        {/* Transport encryption badge during call */}
        {(status === "in_call" ||
          status === "connecting" ||
          status === "reconnecting") &&
          encryptionState !== "inactive" && (
            <div className="pt-2 flex justify-center">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium ${
                  encryptionState === "encrypted"
                    ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-300"
                    : encryptionState === "negotiating"
                      ? "border-sky-400/25 bg-sky-500/10 text-sky-300"
                      : "border-amber-400/25 bg-amber-500/10 text-amber-300"
                }`}
              >
                <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
                {encryptionState === "encrypted"
                  ? "Encrypted P2P Audio (DTLS-SRTP)"
                  : encryptionState === "negotiating"
                    ? "Securing audio stream…"
                    : "Encryption re-negotiating"}
              </span>
            </div>
          )}
      </div>

      {/* Autoplay unlock fallback when browser blocks remote playback */}
      {isAutoplayBlocked &&
        (status === "in_call" || status === "connecting") && (
          <button
            type="button"
            onClick={onUnlockAudio}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-5 py-2.5 text-sm font-medium text-emerald-200 transition hover:bg-emerald-500/25 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <Volume2 aria-hidden="true" className="h-4 w-4" />
            Tap to enable audio
          </button>
        )}

      {/* Inline error banner */}
      {error && (
        <div
          role="alert"
          aria-live="assertive"
          className="w-full max-w-md flex items-start gap-3 rounded-2xl border border-rose-400/30 bg-rose-950/45 px-4 py-3 text-left text-sm text-rose-100 backdrop-blur-sm"
        >
          <AlertCircle
            aria-hidden="true"
            className="h-4.5 w-4.5 mt-0.5 shrink-0 text-rose-300"
          />
          <p className="flex-1 text-xs sm:text-sm leading-relaxed text-rose-100/95">
            {error.message}
          </p>
          <button
            type="button"
            onClick={onClearError}
            aria-label="Dismiss error"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-rose-200/80 transition hover:bg-rose-500/20 hover:text-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
      )}
    </main>
  );
}
