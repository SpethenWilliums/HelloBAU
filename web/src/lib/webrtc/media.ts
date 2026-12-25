import type {
  AudioOutputDevice,
  AudioSinkElement,
  CategorizedMediaError,
  MediaDevicesLike,
  SinkIdResult,
} from "./types";

/**
 * Standard voice-call microphone constraints:
 * mono audio with acoustic echo cancellation, noise suppression,
 * and automatic gain control enabled.
 */
export const AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  channelCount: 1,
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

export class MediaAccessError extends Error {
  readonly categorized: CategorizedMediaError;

  constructor(categorized: CategorizedMediaError) {
    super(categorized.message);
    this.name = "MediaAccessError";
    this.categorized = categorized;
  }
}

function getErrorName(error: unknown): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    typeof (error as { name?: unknown }).name === "string"
  ) {
    return (error as { name: string }).name;
  }
  return "UnknownError";
}

export function categorizeMediaError(error: unknown): CategorizedMediaError {
  if (error instanceof MediaAccessError) {
    return error.categorized;
  }

  const originalName = getErrorName(error);

  switch (originalName) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return {
        category: "permission_denied",
        originalName,
        message:
          "Microphone access was denied. Please allow microphone permission in your browser settings and try again.",
        cause: error,
      };

    case "NotFoundError":
    case "DevicesNotFoundError":
      return {
        category: "not_found",
        originalName,
        message:
          "No microphone was found. Please connect a microphone and try again.",
        cause: error,
      };

    case "NotReadableError":
    case "TrackStartError":
      return {
        category: "device_busy",
        originalName,
        message:
          "Your microphone is busy or unreadable. Close any other app using it and try again.",
        cause: error,
      };

    case "OverconstrainedError":
    case "ConstraintNotSatisfiedError":
      return {
        category: "overconstrained",
        originalName,
        message:
          "Your microphone does not support the requested audio settings.",
        cause: error,
      };

    case "NotSupportedError":
    case "SecurityError":
    case "TypeError":
      return {
        category: "not_supported",
        originalName,
        message:
          "Microphone access requires a supported browser over a secure (HTTPS) connection.",
        cause: error,
      };

    default:
      return {
        category: "unknown",
        originalName,
        message:
          "Unable to access your microphone. Please check your audio device and try again.",
        cause: error,
      };
  }
}

function resolveMediaDevices(
  provided?: MediaDevicesLike,
): MediaDevicesLike | null {
  if (provided) return provided;
  if (
    typeof navigator !== "undefined" &&
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.getUserMedia === "function"
  ) {
    return navigator.mediaDevices;
  }
  return null;
}

export async function requestMicrophoneStream(
  mediaDevices?: MediaDevicesLike,
): Promise<MediaStream> {
  const devices = resolveMediaDevices(mediaDevices);
  if (!devices) {
    throw new MediaAccessError({
      category: "not_supported",
      originalName: "NotSupportedError",
      message:
        "Microphone access is not supported in this browser or context (HTTPS is required).",
    });
  }

  try {
    return await devices.getUserMedia({
      audio: { ...AUDIO_CONSTRAINTS },
      video: false,
    });
  } catch (error) {
    throw new MediaAccessError(categorizeMediaError(error));
  }
}

export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;

  for (const track of stream.getTracks()) {
    try {
      if (track.readyState !== "ended") {
        track.stop();
      }
    } catch {
      // Stopping tracks during teardown must never throw.
    }
  }
}

export function supportsSetSinkId(element?: AudioSinkElement | null): boolean {
  if (element) {
    return typeof element.setSinkId === "function";
  }

  return (
    typeof HTMLMediaElement !== "undefined" &&
    "setSinkId" in HTMLMediaElement.prototype &&
    typeof (HTMLMediaElement.prototype as AudioSinkElement).setSinkId ===
      "function"
  );
}

export async function listAudioOutputDevices(
  mediaDevices?: MediaDevicesLike,
): Promise<AudioOutputDevice[]> {
  const devices = resolveMediaDevices(mediaDevices);
  if (!devices || typeof devices.enumerateDevices !== "function") {
    return [];
  }

  const allDevices = await devices.enumerateDevices();
  const outputs: AudioOutputDevice[] = [];

  for (const device of allDevices) {
    if (device.kind !== "audiooutput") continue;
    const index = outputs.length + 1;
    outputs.push({
      deviceId: device.deviceId,
      label: device.label || `Speaker ${index}`,
    });
  }

  return outputs;
}

export async function applyAudioOutputDevice(
  element: AudioSinkElement | null | undefined,
  deviceId: string,
): Promise<SinkIdResult> {
  if (!element || !supportsSetSinkId(element)) {
    return {
      supported: false,
      applied: false,
      deviceId: null,
    };
  }

  try {
    await element.setSinkId!(deviceId);
    return {
      supported: true,
      applied: true,
      deviceId,
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to switch audio output device.";
    return {
      supported: true,
      applied: false,
      deviceId: null,
      error: message,
    };
  }
}
