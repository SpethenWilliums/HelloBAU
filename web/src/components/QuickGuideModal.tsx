"use client";

import {
  Headphones,
  HeartHandshake,
  Network,
  PhoneCall,
  ShieldCheck,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";

interface QuickGuideModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
}

type GuideLanguage = "both" | "bn" | "en";

const GUIDE_ITEMS = [
  {
    key: "how",
    icon: PhoneCall,
    accent: "text-emerald-300 bg-emerald-500/12 border-emerald-400/25",
    titleBn: "সরাসরি ১-থেকে-১ কল",
    bodyBn:
      "Start চাপুন এবং মাইক্রোফোনের অনুমতি দিন। মুহূর্তেই আপনি অন্য একজন অনলাইন ব্যবহারকারীর সাথে সরাসরি অডিও কলে যুক্ত হবেন। নতুন কারো সাথে কথা বলতে Next এবং কল শেষ করতে Leave চাপুন।",
    titleEn: "How direct anonymous calling works",
    bodyEn:
      "Press Start and allow microphone access to be paired instantly with another online listener. Tap Next to switch partners or Leave to end the call anytime.",
  },
  {
    key: "privacy",
    icon: ShieldCheck,
    accent: "text-sky-300 bg-sky-500/12 border-sky-400/25",
    titleBn: "সম্পূর্ণ গোপনীয়তা ও লগ-মুক্ত",
    bodyBn:
      "কোনো অ্যাকাউন্ট, লগইন বা ফোন নম্বর প্রয়োজন নেই। কলের ইতিহাস, পরিচয় বা কথোপকথন কোথাও সংরক্ষণ করা হয় না। সব তথ্য কেবল অস্থায়ীভাবে মেমোরিতে থাকে।",
    titleEn: "Zero-log privacy guarantee",
    bodyEn:
      "No account, login, or phone number required. No call history, identity, or audio is ever recorded or stored. Session state exists strictly in ephemeral memory.",
  },
  {
    key: "tip",
    icon: Headphones,
    accent: "text-violet-300 bg-violet-500/12 border-violet-400/25",
    titleBn: "পরিষ্কার অডিওর পরামর্শ",
    bodyBn:
      "ইকো এড়াতে এবং স্পষ্টভাবে কথা শুনতে ইয়ারফোন বা হেডফোন ব্যবহার করুন। প্রয়োজনে যেকোনো সময় মাইক্রোফোন বা স্পিকার মিউট করতে পারবেন।",
    titleEn: "Audio quality tip",
    bodyEn:
      "Use earphones or headphones to prevent echo and enjoy clearer voice quality. You can mute your microphone or speaker at any moment without disconnecting.",
  },
  {
    key: "transparency",
    icon: Network,
    accent: "text-amber-300 bg-amber-500/12 border-amber-400/25",
    titleBn: "প্রযুক্তিগত স্বচ্ছতা (IP ঠিকানা)",
    bodyBn:
      "অডিও কল সরাসরি দুই ডিভাইসের মধ্যে (WebRTC) চলে এবং DTLS-SRTP এনক্রিপশনে সুরক্ষিত থাকে। তবে কোনো TURN রিলে সার্ভার কনফিগার করা না থাকলে, সরাসরি সংযোগের সময় অপর প্রান্তের সাথে আপনার IP ঠিকানা বিনিময় হতে পারে।",
    titleEn: "Technical transparency (IP address)",
    bodyEn:
      "Audio streams directly between peers via WebRTC with DTLS-SRTP encryption. When no TURN relay server is configured, your IP address may be exposed to your call partner during the direct peer-to-peer connection.",
  },
  {
    key: "responsibility",
    icon: HeartHandshake,
    accent: "text-rose-300 bg-rose-500/12 border-rose-400/25",
    titleBn: "সদ্ব্যবহার ও ব্যক্তিগত দায়িত্ব",
    bodyBn:
      "এই অ্যাপটি অপরিচিত মানুষের সাথে বন্ধুত্বপূর্ণভাবে ও সম্মানের সাথে কথা বলার জন্য তৈরি করা হয়েছে। এটি ব্যবহার করে কেউ কোনো অপরাধ, হয়রানি বা খারাপ কাজ করলে তার সম্পূর্ণ দায় সেই ব্যক্তিকেই নিতে হবে।",
    titleEn: "Friendly use & personal responsibility",
    bodyEn:
      "This app is built for talking with random people in a friendly and respectful way. Anyone who uses it for any crime, harassment, or harmful activity is solely responsible for their own actions.",
  },
] as const;

export function QuickGuideModal({ isOpen, onClose }: QuickGuideModalProps) {
  const [lang, setLang] = useState<GuideLanguage>("both");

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

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-guide-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-3 sm:p-5 bg-black/75 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-xl max-h-[88dvh] flex flex-col rounded-3xl border border-white/12 bg-surface shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
          <div className="space-y-0.5">
            <h2
              id="quick-guide-title"
              className="text-base sm:text-lg font-semibold tracking-tight text-slate-100"
            >
              দ্রুত নির্দেশিকা · Quick Guide
            </h2>
            <p className="text-xs text-slate-400">
              Hello BAU — বেনামী, সরাসরি ও লগ-মুক্ত অডিও কল
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Quick Guide"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-slate-300 transition hover:bg-white/[0.1] hover:text-white active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
          >
            <X aria-hidden="true" className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Language selector */}
        <div className="flex items-center gap-1.5 border-b border-white/[0.06] bg-white/[0.015] px-5 py-2.5">
          {(
            [
              { id: "both", label: "বাংলা + English" },
              { id: "bn", label: "বাংলা" },
              { id: "en", label: "English" },
            ] as const
          ).map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setLang(option.id)}
              aria-pressed={lang === option.id}
              className={`rounded-full px-3 py-1 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 ${
                lang === option.id
                  ? "bg-emerald-500/20 text-emerald-200 border border-emerald-400/35"
                  : "border border-transparent text-slate-400 hover:bg-white/[0.05] hover:text-slate-200"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {GUIDE_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <article
                key={item.key}
                className="flex gap-3 rounded-2xl border border-white/[0.07] bg-surface-elevated/65 p-3.5"
              >
                <div
                  aria-hidden="true"
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${item.accent}`}
                >
                  <Icon className="h-4.5 w-4.5" />
                </div>
                <div className="space-y-1.5 min-w-0">
                  {(lang === "both" || lang === "bn") && (
                    <div className="space-y-0.5">
                      <h3 className="text-sm font-semibold text-slate-100 leading-snug">
                        {item.titleBn}
                      </h3>
                      <p
                        lang="bn"
                        className="text-xs sm:text-[13px] leading-relaxed text-slate-300"
                      >
                        {item.bodyBn}
                      </p>
                    </div>
                  )}

                  {lang === "both" && (
                    <div className="h-px bg-white/[0.06] my-1.5" />
                  )}

                  {(lang === "both" || lang === "en") && (
                    <div className="space-y-0.5">
                      <h3 className="text-xs sm:text-[13px] font-semibold text-slate-200 leading-snug">
                        {item.titleEn}
                      </h3>
                      <p className="text-xs leading-relaxed text-slate-400">
                        {item.bodyEn}
                      </p>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>

        {/* Footer */}
        <div className="border-t border-white/[0.08] px-5 py-3.5 flex items-center justify-between gap-3 bg-surface">
          <span className="text-[11px] text-slate-500">
            Created by Imran &amp; Arefin
          </span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-10 items-center justify-center rounded-xl bg-emerald-500 px-5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
          >
            বুঝেছি · Got it
          </button>
        </div>
      </div>
    </div>
  );
}
