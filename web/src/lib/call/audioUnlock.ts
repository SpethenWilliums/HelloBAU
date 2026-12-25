/**
 * Mobile-safe audio unlock helper designed to run inside a user gesture
 * (e.g., tapping Start / Find New / Next) so subsequent remote WebRTC audio
 * playback is not blocked by iOS Safari or Chrome autoplay policies.
 *
 * Uses a short timeout around `AudioContext.resume()` so it can never hang
 * indefinitely on browsers that stall suspended audio contexts.
 */
const RESUME_TIMEOUT_MS = 300;

export async function unlockAudioPlayback(
  audioElement: HTMLMediaElement | null,
): Promise<boolean> {
  if (typeof window === "undefined") {
    return false;
  }

  let unlocked = false;

  // 1. Prime Web Audio context inside the user gesture (bounded by short timeout).
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;

  if (AudioCtx) {
    let ctx: AudioContext | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      ctx = new AudioCtx();
      if (ctx.state === "suspended") {
        await Promise.race([
          ctx.resume(),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, RESUME_TIMEOUT_MS);
          }),
        ]);
      }
      if (ctx.state === "running") {
        const buffer = ctx.createBuffer(1, 1, 22_050);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.start(0);
        unlocked = true;
      }
    } catch {
      // Ignore if AudioContext is restricted; fall through to element play attempt.
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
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
