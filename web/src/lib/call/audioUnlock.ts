/**
 * Mobile-safe audio unlock helper designed to run inside a user gesture
 * (e.g., tapping Start / Find New) so subsequent remote WebRTC audio
 * playback is not blocked by iOS Safari or Chrome autoplay policies.
 */
export async function unlockAudioPlayback(
  audioElement: HTMLMediaElement | null,
): Promise<boolean> {
  if (typeof window === "undefined") {
    return false;
  }

  let unlocked = false;

  // 1. Resume/prime Web Audio context inside user gesture.
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;

  if (AudioCtx) {
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioCtx();
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
      const buffer = ctx.createBuffer(1, 1, 22_050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
      unlocked = true;
    } catch {
      // Ignore if AudioContext is restricted; fall through to element play attempt.
    } finally {
      if (ctx && typeof ctx.close === "function") {
        void ctx.close().catch(() => {});
      }
    }
  }

  // 2. If a remote stream is already attached to the audio element, try playing it.
  if (audioElement && audioElement.srcObject) {
    try {
      await audioElement.play();
      unlocked = true;
    } catch {
      return false;
    }
  }

  return unlocked;
}
