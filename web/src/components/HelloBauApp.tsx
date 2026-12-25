"use client";

import { useEffect, useRef, useState } from "react";
import { useCallSession } from "@/hooks/useCallSession";
import { CallControls } from "./CallControls";
import { CallStage } from "./CallStage";
import { ChatPanel } from "./ChatPanel";
import { QuickGuideModal } from "./QuickGuideModal";
import { StatusBar } from "./StatusBar";

const GUIDE_SEEN_SESSION_KEY = "hello_bau_guide_seen";

export function HelloBauApp() {
  const session = useCallSession({
    autoConnectForOnlineCount: true,
    requestMicOnMount: true,
  });

  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [hasUnreadChat, setHasUnreadChat] = useState(false);
  const lastSeenMessageIdRef = useRef<string | null>(null);

  const canChat =
    session.isDataChannelOpen ||
    session.status === "in_call" ||
    session.status === "reconnecting";

  // Auto-close chat panel and clear unread badge when leaving a call.
  useEffect(() => {
    if (!canChat && session.status !== "connecting") {
      setIsChatOpen(false);
      setHasUnreadChat(false);
      lastSeenMessageIdRef.current = null;
    }
  }, [canChat, session.status]);

  // Show unread dot when a partner message arrives while the chat panel is closed.
  useEffect(() => {
    const latest = session.messages.at(-1);
    if (!latest) {
      setHasUnreadChat(false);
      lastSeenMessageIdRef.current = null;
      return;
    }
    if (latest.id !== lastSeenMessageIdRef.current) {
      lastSeenMessageIdRef.current = latest.id;
      if (latest.sender === "partner" && !isChatOpen) {
        setHasUnreadChat(true);
      }
    }
  }, [session.messages, isChatOpen]);

  const handleToggleChat = (): void => {
    setIsChatOpen((prev) => {
      const next = !prev;
      if (next) {
        setHasUnreadChat(false);
      }
      return next;
    });
  };

  // Show the bilingual Quick Guide once per fresh session (sessionStorage only;
  // no cookies, no persistent disk tracking).
  useEffect(() => {
    try {
      if (window.sessionStorage.getItem(GUIDE_SEEN_SESSION_KEY) !== "1") {
        setIsGuideOpen(true);
      }
    } catch {
      setIsGuideOpen(true);
    }
  }, []);

  const handleCloseGuide = (): void => {
    setIsGuideOpen(false);
    try {
      window.sessionStorage.setItem(GUIDE_SEEN_SESSION_KEY, "1");
    } catch {
      // Ignore storage access errors in strict private browsing modes.
    }
  };

  return (
    <div className="bg-ambient safe-viewport min-h-dvh w-full flex flex-col justify-between gap-4 [@media(max-height:540px)]:gap-2">
      {/* Persistent invisible audio element for remote WebRTC audio stream
          (avoids display:none so iOS Safari/mobile playback stays reliable) */}
      <audio
        ref={session.audioRef}
        autoPlay
        playsInline
        aria-hidden="true"
        className="pointer-events-none fixed h-px w-px opacity-0"
      />

      {/* Top status bar */}
      <StatusBar
        status={session.status}
        onlineCount={session.onlineCount}
        isAudioActive={session.status === "in_call"}
        isSpeakerMuted={session.isSpeakerMuted}
        onOpenGuide={() => setIsGuideOpen(true)}
      />

      {/* Main call stage */}
      <CallStage
        status={session.status}
        queuePosition={session.queuePosition}
        partnerLeaveReason={session.partnerLeaveReason}
        isMicMuted={session.isMicMuted}
        isSpeakerMuted={session.isSpeakerMuted}
        encryptionState={session.encryptionState}
        isAutoplayBlocked={session.isAutoplayBlocked}
        error={session.error}
        onUnlockAudio={() => {
          void session.unlockAudio();
        }}
        onClearError={session.clearError}
      />

      {/* Bottom control dock + subtle credit */}
      <footer className="w-full flex flex-col items-center gap-3 [@media(max-height:540px)]:gap-1.5">
        <CallControls
          status={session.status}
          isMicMuted={session.isMicMuted}
          isSpeakerMuted={session.isSpeakerMuted}
          isBusy={session.isBusy}
          isChatOpen={isChatOpen}
          hasUnreadChat={hasUnreadChat}
          canChat={canChat}
          onStart={() => {
            void session.start();
          }}
          onNext={() => {
            void session.nextPartner();
          }}
          onFindNew={() => {
            void session.findNew();
          }}
          onLeave={session.leave}
          onToggleMic={() => {
            session.toggleMicMute();
          }}
          onToggleSpeaker={() => {
            session.toggleSpeakerMute();
          }}
          onToggleChat={handleToggleChat}
        />

        <p className="text-[11px] tracking-wide text-slate-500">
          Created by <span className="text-slate-400">Imran &amp; Arefin</span>
        </p>
      </footer>

      {/* Ephemeral P2P encrypted chat panel */}
      <ChatPanel
        isOpen={isChatOpen}
        isChannelOpen={session.isDataChannelOpen}
        messages={session.messages}
        isPartnerTyping={session.isPartnerTyping}
        onSend={session.sendChatMessage}
        onTyping={session.setTyping}
        onClose={() => setIsChatOpen(false)}
      />

      {/* Bilingual Quick Guide modal (Bengali + English) */}
      <QuickGuideModal isOpen={isGuideOpen} onClose={handleCloseGuide} />
    </div>
  );
}
