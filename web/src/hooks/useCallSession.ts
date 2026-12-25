"use client";

import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  type RefCallback,
} from "react";
import {
  INITIAL_CALL_SESSION_STATE,
  callSessionReducer,
  canFindNewPartner,
  canStartCall,
  canSwitchPartner,
  unlockAudioPlayback,
  type CallError,
  type CallSessionController,
  type CallStatus,
  type UseCallSessionOptions,
} from "../lib/call";
import {
  createSignalingSocket,
  resolveSignalingUrl,
  type TypedSignalingSocket,
} from "../lib/signaling/client";
import type {
  MatchPayload,
  PartnerLeftPayload,
  ServerIceCandidatePayload,
  ServerOfferAnswerPayload,
  SignalingErrorPayload,
} from "../lib/signaling/types";
import {
  MediaAccessError,
  WebRTCAudioEngine,
  categorizeMediaError,
  requestMicrophoneStream,
  stopMediaStream,
  supportsSetSinkId,
  type ConnectionSnapshot,
  type SinkIdResult,
  type WebRTCEngineError,
} from "../lib/webrtc";

const DEFAULT_RECONNECT_TIMEOUT_MS = 12_000;
const DEFAULT_ICE_RESTART_DELAY_MS = 1_500;
const SOCKET_CONNECT_TIMEOUT_MS = 25_000;

interface PendingRoomSignals {
  roomId: string;
  offer: ServerOfferAnswerPayload | null;
  answer: ServerOfferAnswerPayload | null;
  iceCandidates: ServerIceCandidatePayload[];
}

function hasLiveAudioTrack(stream: MediaStream | null): boolean {
  return (
    stream?.getAudioTracks().some((track) => track.readyState === "live") ??
    false
  );
}

/**
 * Call session state controller hook for Hello BAU.
 *
 * Keeps all mutable session resources (Socket.io client, active room ID,
 * WebRTCAudioEngine / RTCPeerConnection, local & remote MediaStreams, audio
 * element reference, timers, and cancellation epochs) inside React refs so
 * they survive rerenders and mobile portrait/landscape orientation changes
 * without dropping an active call.
 */
export function useCallSession(
  options: UseCallSessionOptions = {},
): CallSessionController {
  const {
    signalingUrl,
    autoConnectForOnlineCount = false,
    requestMicOnMount = false,
    reconnectTimeoutMs = DEFAULT_RECONNECT_TIMEOUT_MS,
    iceRestartDelayMs = DEFAULT_ICE_RESTART_DELAY_MS,
  } = options;

  const [state, dispatch] = useReducer(
    callSessionReducer,
    INITIAL_CALL_SESSION_STATE,
  );

  // Persistent mutable resources (survive rerenders and orientation changes)
  const socketRef = useRef<TypedSignalingSocket | null>(null);
  const engineRef = useRef<WebRTCAudioEngine | null>(null);
  const roomIdRef = useRef<string | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const audioElementRef = useRef<HTMLAudioElement | null>(null);

  // Synchronized mirrors for event callbacks (avoid stale closures)
  const statusRef = useRef<CallStatus>(state.status);
  const micMutedRef = useRef<boolean>(state.isMicMuted);
  const speakerMutedRef = useRef<boolean>(state.isSpeakerMuted);

  // Guards & recovery state
  const isUnmountedRef = useRef<boolean>(false);
  const actionInFlightRef = useRef<boolean>(false);
  const sessionEpochRef = useRef<number>(0);
  const wantInQueueRef = useRef<boolean>(false);
  const hadIceRestartRef = useRef<boolean>(false);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const iceRestartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const detachSocketListenersRef = useRef<(() => void) | null>(null);
  const engineReadyRoomRef = useRef<string | null>(null);
  const pendingSignalsRef = useRef<PendingRoomSignals | null>(null);

  // Keep options fresh inside stable callbacks
  const optionsRef = useRef({
    signalingUrl,
    reconnectTimeoutMs,
    iceRestartDelayMs,
  });
  optionsRef.current = {
    signalingUrl,
    reconnectTimeoutMs,
    iceRestartDelayMs,
  };

  statusRef.current = state.status;
  micMutedRef.current = state.isMicMuted;
  speakerMutedRef.current = state.isSpeakerMuted;

  const clearRecoveryTimers = useCallback((): void => {
    if (iceRestartTimerRef.current !== null) {
      clearTimeout(iceRestartTimerRef.current);
      iceRestartTimerRef.current = null;
    }
    if (reconnectTimerRef.current !== null) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (typingTimeoutRef.current !== null) {
      clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
  }, []);

  const releaseLocalStream = useCallback((): void => {
    if (localStreamRef.current) {
      stopMediaStream(localStreamRef.current);
      localStreamRef.current = null;
    }
  }, []);

  const resetCallResources = useCallback(
    (stopLocalStream: boolean): void => {
      clearRecoveryTimers();
      hadIceRestartRef.current = false;
      roomIdRef.current = null;
      remoteStreamRef.current = null;
      engineReadyRoomRef.current = null;
      pendingSignalsRef.current = null;

      engineRef.current?.teardown({ stopLocalStream });

      if (stopLocalStream) {
        releaseLocalStream();
      }
    },
    [clearRecoveryTimers, releaseLocalStream],
  );

  const scheduleReconnectFallback = useCallback(
    (reason: "signaling" | "webrtc"): void => {
      if (reconnectTimerRef.current !== null) {
        return;
      }

      const epoch = sessionEpochRef.current;
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        if (isUnmountedRef.current || epoch !== sessionEpochRef.current) {
          return;
        }

        if (reason === "webrtc" && roomIdRef.current !== null) {
          const socket = socketRef.current;
          if (socket?.connected) {
            socket.emit("hang_up");
          }
          resetCallResources(true);
          wantInQueueRef.current = false;
          statusRef.current = "partner_left";
          dispatch({
            type: "PARTNER_LEFT",
            reason: "disconnected",
            error: {
              code: "CONNECTION_FAILED",
              message:
                "Audio connection was lost and could not be restored. Try finding a new partner.",
              recoverable: true,
            },
          });
          return;
        }

        if (reason === "signaling" && wantInQueueRef.current) {
          resetCallResources(true);
          wantInQueueRef.current = false;
          statusRef.current = "idle";
          dispatch({
            type: "RESET_TO_IDLE",
            error: {
              code: "SIGNALING_ERROR",
              message:
                "Lost connection to the matchmaking server. Please try again.",
              recoverable: true,
            },
          });
        }
      }, optionsRef.current.reconnectTimeoutMs);
    },
    [resetCallResources],
  );

  const handleEngineStateChange = useCallback(
    (snapshot: ConnectionSnapshot): void => {
      if (isUnmountedRef.current) return;

      dispatch({ type: "WEBRTC_SNAPSHOT", snapshot });

      if (
        roomIdRef.current === null ||
        statusRef.current === "idle" ||
        statusRef.current === "partner_left"
      ) {
        return;
      }

      const connected =
        snapshot.connectionState === "connected" ||
        snapshot.iceConnectionState === "connected" ||
        snapshot.iceConnectionState === "completed";

      if (connected) {
        clearRecoveryTimers();
        hadIceRestartRef.current = false;
        if (statusRef.current !== "in_call") {
          statusRef.current = "in_call";
          dispatch({ type: "CALL_CONNECTED" });
        }
        return;
      }

      if (
        snapshot.iceConnectionState === "failed" ||
        snapshot.connectionState === "failed"
      ) {
        if (statusRef.current !== "reconnecting") {
          statusRef.current = "reconnecting";
          dispatch({ type: "RECONNECTING" });
        }
        if (!hadIceRestartRef.current && socketRef.current?.connected) {
          hadIceRestartRef.current = true;
          void engineRef.current?.restartIce();
        }
        scheduleReconnectFallback("webrtc");
        return;
      }

      if (
        snapshot.iceConnectionState === "disconnected" ||
        snapshot.connectionState === "disconnected"
      ) {
        if (statusRef.current !== "reconnecting") {
          statusRef.current = "reconnecting";
          dispatch({ type: "RECONNECTING" });
        }

        if (iceRestartTimerRef.current === null) {
          const epoch = sessionEpochRef.current;
          iceRestartTimerRef.current = setTimeout(() => {
            iceRestartTimerRef.current = null;
            if (
              isUnmountedRef.current ||
              epoch !== sessionEpochRef.current ||
              roomIdRef.current === null
            ) {
              return;
            }
            const latest = engineRef.current?.getSnapshot();
            if (
              latest &&
              (latest.iceConnectionState === "disconnected" ||
                latest.connectionState === "disconnected") &&
              !hadIceRestartRef.current &&
              socketRef.current?.connected
            ) {
              hadIceRestartRef.current = true;
              void engineRef.current?.restartIce();
            }
          }, optionsRef.current.iceRestartDelayMs);
        }

        scheduleReconnectFallback("webrtc");
      }
    },
    [clearRecoveryTimers, scheduleReconnectFallback],
  );

  const handleEngineError = useCallback((error: WebRTCEngineError): void => {
    if (isUnmountedRef.current) return;

    if (error.code === "MEDIA_ERROR") {
      const mapped: CallError = {
        code: "MIC_ERROR",
        message: error.message,
        mediaCategory: error.mediaError?.category,
        recoverable: true,
      };
      dispatch({ type: "SET_ERROR", error: mapped });
      return;
    }

    if (error.code === "PEER_CONNECTION_ERROR") {
      // Recovery flow is coordinated via handleEngineStateChange; avoid overwriting
      // a more specific user-facing message until recovery times out.
      return;
    }

    if (error.code === "AUDIO_OUTPUT_ERROR") {
      dispatch({
        type: "SET_ERROR",
        error: {
          code: "UNKNOWN",
          message: error.message,
          recoverable: true,
        },
      });
    }
  }, []);

  const ensureEngine = useCallback((): WebRTCAudioEngine => {
    if (engineRef.current && !engineRef.current.getSnapshot().isDisposed) {
      return engineRef.current;
    }

    const engine = new WebRTCAudioEngine({
      signaling: {
        sendOffer: (payload) => {
          const socket = socketRef.current;
          if (socket?.connected && roomIdRef.current === payload.roomId) {
            socket.emit("webrtc_offer", payload);
          }
        },
        sendAnswer: (payload) => {
          const socket = socketRef.current;
          if (socket?.connected && roomIdRef.current === payload.roomId) {
            socket.emit("webrtc_answer", payload);
          }
        },
        sendIceCandidate: (payload) => {
          const socket = socketRef.current;
          if (socket?.connected && roomIdRef.current === payload.roomId) {
            socket.emit("webrtc_ice_candidate", payload);
          }
        },
      },
      callbacks: {
        onStateChange: handleEngineStateChange,
        onRemoteStream: (stream) => {
          remoteStreamRef.current = stream;
        },
        onAutoplayBlocked: (blocked) => {
          if (!isUnmountedRef.current) {
            dispatch({ type: "SET_AUTOPLAY_BLOCKED", blocked });
          }
        },
        onChatMessage: (message) => {
          if (isUnmountedRef.current) return;
          if (typingTimeoutRef.current !== null) {
            clearTimeout(typingTimeoutRef.current);
            typingTimeoutRef.current = null;
          }
          dispatch({ type: "ADD_CHAT_MESSAGE", message });
        },
        onPartnerTyping: (isTyping) => {
          if (isUnmountedRef.current) return;
          if (typingTimeoutRef.current !== null) {
            clearTimeout(typingTimeoutRef.current);
            typingTimeoutRef.current = null;
          }
          dispatch({ type: "SET_PARTNER_TYPING", isTyping });
          if (isTyping) {
            typingTimeoutRef.current = setTimeout(() => {
              typingTimeoutRef.current = null;
              if (!isUnmountedRef.current) {
                dispatch({ type: "SET_PARTNER_TYPING", isTyping: false });
              }
            }, 3_500);
          }
        },
        onError: handleEngineError,
      },
    });

    engine.setMicMuted(micMutedRef.current);
    engine.setSpeakerMuted(speakerMutedRef.current);
    if (audioElementRef.current) {
      engine.attachAudioElement(audioElementRef.current);
    }

    engineRef.current = engine;
    return engine;
  }, [handleEngineError, handleEngineStateChange]);

  const ensureLocalStream = useCallback(
    async (expectedEpoch: number): Promise<MediaStream | null> => {
      if (hasLiveAudioTrack(localStreamRef.current)) {
        const existing = localStreamRef.current!;
        for (const track of existing.getAudioTracks()) {
          track.enabled = !micMutedRef.current;
        }
        return existing;
      }

      releaseLocalStream();
      const stream = await requestMicrophoneStream();

      // If user clicked Leave or component unmounted while the permission
      // dialog was open, stop the newly acquired track immediately so the
      // mic indicator never stays stuck on.
      if (isUnmountedRef.current || expectedEpoch !== sessionEpochRef.current) {
        stopMediaStream(stream);
        return null;
      }

      for (const track of stream.getAudioTracks()) {
        track.enabled = !micMutedRef.current;
      }
      localStreamRef.current = stream;
      return stream;
    },
    [releaseLocalStream],
  );

  const ensureSocket = useCallback((): TypedSignalingSocket => {
    if (socketRef.current) {
      return socketRef.current;
    }

    const url = resolveSignalingUrl(optionsRef.current.signalingUrl);
    const socket = createSignalingSocket(url);
    socketRef.current = socket;

    const onConnect = (): void => {
      if (isUnmountedRef.current) return;
      dispatch({ type: "SET_SOCKET_CONNECTED", connected: true });

      if (
        statusRef.current === "reconnecting" &&
        roomIdRef.current === null &&
        wantInQueueRef.current
      ) {
        clearRecoveryTimers();
        statusRef.current = "searching";
        dispatch({ type: "SET_STATUS", status: "searching" });
        socket.emit("find_partner");
      } else if (
        statusRef.current === "reconnecting" &&
        roomIdRef.current !== null
      ) {
        const snapshot = engineRef.current?.getSnapshot();
        if (snapshot?.connectionState === "connected") {
          clearRecoveryTimers();
          statusRef.current = "in_call";
          dispatch({ type: "CALL_CONNECTED" });
        } else if (!hadIceRestartRef.current) {
          hadIceRestartRef.current = true;
          void engineRef.current?.restartIce();
        }
      }
    };

    const onDisconnect = (): void => {
      if (isUnmountedRef.current) return;
      dispatch({ type: "SET_SOCKET_CONNECTED", connected: false });

      if (statusRef.current === "searching") {
        statusRef.current = "reconnecting";
        dispatch({ type: "RECONNECTING" });
        scheduleReconnectFallback("signaling");
      }
      // If currently in an active P2P WebRTC call, keep the direct audio
      // path alive; WebRTC state monitoring handles any actual media drop.
    };

    const onOnlineCount = (payload: { count: number }): void => {
      if (isUnmountedRef.current) return;
      dispatch({ type: "SET_ONLINE_COUNT", count: payload.count });
    };

    const onQueueJoined = (payload: { position: number }): void => {
      if (isUnmountedRef.current) return;
      if (
        statusRef.current === "connecting" ||
        statusRef.current === "searching" ||
        statusRef.current === "reconnecting"
      ) {
        statusRef.current = "searching";
        dispatch({ type: "QUEUE_JOINED", position: payload.position });
      }
    };

    const onQueueLeft = (): void => {
      if (isUnmountedRef.current) return;
      dispatch({ type: "QUEUE_LEFT" });
    };

    const onMatched = (payload: MatchPayload): void => {
      if (
        isUnmountedRef.current ||
        statusRef.current === "idle" ||
        statusRef.current === "partner_left"
      ) {
        socket.emit("hang_up");
        return;
      }

      sessionEpochRef.current += 1;
      const epoch = sessionEpochRef.current;

      clearRecoveryTimers();
      hadIceRestartRef.current = false;
      wantInQueueRef.current = false;
      roomIdRef.current = payload.roomId;
      engineReadyRoomRef.current = null;
      pendingSignalsRef.current = {
        roomId: payload.roomId,
        offer: null,
        answer: null,
        iceCandidates: [],
      };
      statusRef.current = "connecting";
      dispatch({ type: "MATCHED", roomId: payload.roomId });

      const engine = ensureEngine();

      void (async () => {
        let localStream: MediaStream | null;
        try {
          localStream = await ensureLocalStream(epoch);
        } catch (error) {
          if (isUnmountedRef.current || epoch !== sessionEpochRef.current) {
            return;
          }
          const mediaError =
            error instanceof MediaAccessError
              ? error.categorized
              : categorizeMediaError(error);
          socket.emit("hang_up");
          resetCallResources(true);
          statusRef.current = "idle";
          dispatch({
            type: "RESET_TO_IDLE",
            error: {
              code: "MIC_ERROR",
              message: mediaError.message,
              mediaCategory: mediaError.category,
              recoverable: true,
            },
          });
          return;
        }

        if (
          !localStream ||
          isUnmountedRef.current ||
          epoch !== sessionEpochRef.current
        ) {
          return;
        }

        const started = await engine.startSession({
          roomId: payload.roomId,
          role: payload.role,
          polite: payload.polite,
          localStream,
          audioElement: audioElementRef.current,
        });

        if (
          !started &&
          !isUnmountedRef.current &&
          epoch === sessionEpochRef.current
        ) {
          socket.emit("hang_up");
          resetCallResources(true);
          statusRef.current = "idle";
          dispatch({
            type: "RESET_TO_IDLE",
            error: {
              code: "CONNECTION_FAILED",
              message: "Could not start the audio session. Please try again.",
              recoverable: true,
            },
          });
          return;
        }

        if (
          isUnmountedRef.current ||
          epoch !== sessionEpochRef.current ||
          roomIdRef.current !== payload.roomId
        ) {
          return;
        }

        // Flush any SDP offer/answer or ICE candidates that arrived while
        // the microphone stream was still being acquired.
        engineReadyRoomRef.current = payload.roomId;
        const pending = pendingSignalsRef.current;
        pendingSignalsRef.current = null;
        if (pending && pending.roomId === payload.roomId) {
          if (pending.offer) {
            await engine.handleOffer(pending.offer);
          }
          if (pending.answer) {
            await engine.handleAnswer(pending.answer);
          }
          for (const ice of pending.iceCandidates) {
            await engine.handleIceCandidate(ice);
          }
        }
      })();
    };

    const onPartnerLeft = (payload: PartnerLeftPayload): void => {
      if (isUnmountedRef.current) return;
      if (roomIdRef.current && payload.roomId !== roomIdRef.current) {
        return;
      }

      sessionEpochRef.current += 1;
      wantInQueueRef.current = false;
      resetCallResources(true);
      statusRef.current = "partner_left";
      dispatch({ type: "PARTNER_LEFT", reason: payload.reason });
    };

    const onWebRTCOffer = (payload: ServerOfferAnswerPayload): void => {
      if (isUnmountedRef.current || payload.roomId !== roomIdRef.current) return;
      if (engineReadyRoomRef.current !== payload.roomId) {
        if (pendingSignalsRef.current?.roomId === payload.roomId) {
          pendingSignalsRef.current.offer = payload;
        }
        return;
      }
      void engineRef.current?.handleOffer(payload);
    };

    const onWebRTCAnswer = (payload: ServerOfferAnswerPayload): void => {
      if (isUnmountedRef.current || payload.roomId !== roomIdRef.current) return;
      if (engineReadyRoomRef.current !== payload.roomId) {
        if (pendingSignalsRef.current?.roomId === payload.roomId) {
          pendingSignalsRef.current.answer = payload;
        }
        return;
      }
      void engineRef.current?.handleAnswer(payload);
    };

    const onWebRTCIceCandidate = (payload: ServerIceCandidatePayload): void => {
      if (isUnmountedRef.current || payload.roomId !== roomIdRef.current) return;
      if (engineReadyRoomRef.current !== payload.roomId) {
        if (
          pendingSignalsRef.current?.roomId === payload.roomId &&
          pendingSignalsRef.current.iceCandidates.length < 200
        ) {
          pendingSignalsRef.current.iceCandidates.push(payload);
        }
        return;
      }
      void engineRef.current?.handleIceCandidate(payload);
    };

    const onSignalingError = (payload: SignalingErrorPayload): void => {
      if (isUnmountedRef.current) return;
      if (
        payload.code === "INVALID_ROOM" ||
        payload.code === "ALREADY_IN_ROOM"
      ) {
        return;
      }
      dispatch({
        type: "SET_ERROR",
        error: {
          code: "SIGNALING_ERROR",
          message: payload.message,
          recoverable: true,
        },
      });
    };

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("online_count", onOnlineCount);
    socket.on("queue_joined", onQueueJoined);
    socket.on("queue_left", onQueueLeft);
    socket.on("matched", onMatched);
    socket.on("partner_left", onPartnerLeft);
    socket.on("webrtc_offer", onWebRTCOffer);
    socket.on("webrtc_answer", onWebRTCAnswer);
    socket.on("webrtc_ice_candidate", onWebRTCIceCandidate);
    socket.on("signaling_error", onSignalingError);

    detachSocketListenersRef.current = () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("online_count", onOnlineCount);
      socket.off("queue_joined", onQueueJoined);
      socket.off("queue_left", onQueueLeft);
      socket.off("matched", onMatched);
      socket.off("partner_left", onPartnerLeft);
      socket.off("webrtc_offer", onWebRTCOffer);
      socket.off("webrtc_answer", onWebRTCAnswer);
      socket.off("webrtc_ice_candidate", onWebRTCIceCandidate);
      socket.off("signaling_error", onSignalingError);
    };

    return socket;
  }, [
    clearRecoveryTimers,
    ensureEngine,
    ensureLocalStream,
    resetCallResources,
    scheduleReconnectFallback,
  ]);

  const waitForSocketConnection = useCallback(
    (socket: TypedSignalingSocket): Promise<void> => {
      if (socket.connected) {
        return Promise.resolve();
      }

      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          cleanup();
          reject(
            new Error(
              "Timed out connecting to the signaling server. Please try again.",
            ),
          );
        }, SOCKET_CONNECT_TIMEOUT_MS);

        const onConnect = () => {
          cleanup();
          resolve();
        };

        let attempts = 0;
        const onConnectError = () => {
          attempts += 1;
          // Allow brief retries (e.g., Render cold start or mobile blip)
          // before surfacing an error to the user.
          if (attempts >= 3) {
            cleanup();
            reject(
              new Error(
                "Unable to reach the signaling server. Check your connection and try again.",
              ),
            );
          }
        };

        const cleanup = () => {
          clearTimeout(timer);
          socket.off("connect", onConnect);
          socket.off("connect_error", onConnectError);
        };

        socket.on("connect", onConnect);
        socket.on("connect_error", onConnectError);
        socket.connect();
      });
    },
    [],
  );

  const start = useCallback(async (): Promise<void> => {
    if (
      isUnmountedRef.current ||
      actionInFlightRef.current ||
      !canStartCall(statusRef.current)
    ) {
      return;
    }

    actionInFlightRef.current = true;
    sessionEpochRef.current += 1;
    const epoch = sessionEpochRef.current;

    clearRecoveryTimers();
    hadIceRestartRef.current = false;
    wantInQueueRef.current = false;
    statusRef.current = "connecting";
    dispatch({ type: "SET_BUSY", isBusy: true });
    dispatch({ type: "CLEAR_ERROR" });
    dispatch({ type: "SET_STATUS", status: "connecting" });

    try {
      // Prime audio playback non-blocking inside the user gesture so a stalled
      // AudioContext.resume() can never block matchmaking.
      void unlockAudioPlayback(audioElementRef.current).then((unlocked) => {
        if (unlocked && !isUnmountedRef.current) {
          dispatch({ type: "SET_AUTOPLAY_BLOCKED", blocked: false });
        }
      });

      if (isUnmountedRef.current || epoch !== sessionEpochRef.current) return;

      // Ensure microphone permission before joining matchmaking queue.
      try {
        const stream = await ensureLocalStream(epoch);
        if (!stream) return;
      } catch (error) {
        if (isUnmountedRef.current || epoch !== sessionEpochRef.current) return;
        const mediaError =
          error instanceof MediaAccessError
            ? error.categorized
            : categorizeMediaError(error);
        statusRef.current = "idle";
        dispatch({
          type: "RESET_TO_IDLE",
          preserveMicMute: true,
          error: {
            code: "MIC_ERROR",
            message: mediaError.message,
            mediaCategory: mediaError.category,
            recoverable: true,
          },
        });
        return;
      }

      if (isUnmountedRef.current || epoch !== sessionEpochRef.current) return;

      // Initialize signaling socket lazily and connect.
      let socket: TypedSignalingSocket;
      try {
        socket = ensureSocket();
        await waitForSocketConnection(socket);
      } catch (error) {
        if (isUnmountedRef.current || epoch !== sessionEpochRef.current) return;
        releaseLocalStream();
        statusRef.current = "idle";
        dispatch({
          type: "RESET_TO_IDLE",
          preserveMicMute: true,
          error: {
            code: "SIGNALING_ERROR",
            message:
              error instanceof Error
                ? error.message
                : "Could not connect to the signaling server.",
            recoverable: true,
          },
        });
        return;
      }

      if (isUnmountedRef.current || epoch !== sessionEpochRef.current) return;

      ensureEngine();
      wantInQueueRef.current = true;
      statusRef.current = "searching";
      dispatch({ type: "SET_STATUS", status: "searching" });
      socket.emit("find_partner");
    } finally {
      if (!isUnmountedRef.current && epoch === sessionEpochRef.current) {
        dispatch({ type: "SET_BUSY", isBusy: false });
      }
      actionInFlightRef.current = false;
    }
  }, [
    clearRecoveryTimers,
    ensureEngine,
    ensureLocalStream,
    ensureSocket,
    releaseLocalStream,
    waitForSocketConnection,
  ]);

  const nextPartner = useCallback(async (): Promise<void> => {
    if (
      isUnmountedRef.current ||
      actionInFlightRef.current ||
      !canSwitchPartner(statusRef.current)
    ) {
      return;
    }

    // Keep audio playback unlocked inside user gesture.
    void unlockAudioPlayback(audioElementRef.current);

    actionInFlightRef.current = true;
    sessionEpochRef.current += 1;
    const epoch = sessionEpochRef.current;
    dispatch({ type: "SET_BUSY", isBusy: true });
    dispatch({ type: "CLEAR_ERROR" });

    let shouldDelegateStart = false;
    try {
      // Tear down the active peer connection & remote stream while keeping
      // the user's mic stream warm for immediate re-matching.
      resetCallResources(false);
      dispatch({ type: "CLEAR_CHAT" });
      wantInQueueRef.current = true;

      const socket = socketRef.current;
      if (socket?.connected) {
        statusRef.current = "searching";
        dispatch({ type: "SET_STATUS", status: "searching" });
        socket.emit("next_partner");
      } else if (socket) {
        statusRef.current = "reconnecting";
        dispatch({ type: "RECONNECTING" });
        socket.connect();
        scheduleReconnectFallback("signaling");
      } else {
        shouldDelegateStart = true;
        statusRef.current = "idle";
        dispatch({ type: "SET_STATUS", status: "idle" });
      }
    } finally {
      if (!isUnmountedRef.current && epoch === sessionEpochRef.current) {
        dispatch({ type: "SET_BUSY", isBusy: false });
      }
      actionInFlightRef.current = false;
    }

    if (shouldDelegateStart && !isUnmountedRef.current) {
      await start();
    }
  }, [resetCallResources, scheduleReconnectFallback, start]);

  const findNew = useCallback(async (): Promise<void> => {
    if (
      isUnmountedRef.current ||
      actionInFlightRef.current ||
      !canFindNewPartner(statusRef.current)
    ) {
      return;
    }
    await start();
  }, [start]);

  const leave = useCallback((): void => {
    // Never gated by actionInFlightRef so users can always cancel/hang up immediately.
    sessionEpochRef.current += 1;
    actionInFlightRef.current = false;
    wantInQueueRef.current = false;

    const socket = socketRef.current;
    if (socket?.connected) {
      socket.emit("hang_up");
    }

    resetCallResources(true);

    if (socket) {
      socket.disconnect();
    }

    micMutedRef.current = false;
    statusRef.current = "idle";
    dispatch({ type: "RESET_TO_IDLE" });
  }, [resetCallResources]);

  const setMicMuted = useCallback((muted: boolean): boolean => {
    micMutedRef.current = muted;
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getAudioTracks()) {
        track.enabled = !muted;
      }
    }
    engineRef.current?.setMicMuted(muted);
    dispatch({ type: "SET_MIC_MUTED", muted });
    return muted;
  }, []);

  const toggleMicMute = useCallback((): boolean => {
    return setMicMuted(!micMutedRef.current);
  }, [setMicMuted]);

  const setSpeakerMuted = useCallback((muted: boolean): boolean => {
    speakerMutedRef.current = muted;
    if (audioElementRef.current) {
      audioElementRef.current.muted = muted;
    }
    engineRef.current?.setSpeakerMuted(muted);
    dispatch({ type: "SET_SPEAKER_MUTED", muted });
    return muted;
  }, []);

  const toggleSpeakerMute = useCallback((): boolean => {
    return setSpeakerMuted(!speakerMutedRef.current);
  }, [setSpeakerMuted]);

  const setAudioOutputDevice = useCallback(
    async (deviceId: string): Promise<SinkIdResult> => {
      const engine = ensureEngine();
      const result = await engine.setAudioOutputDevice(deviceId);
      if (result.applied && !isUnmountedRef.current) {
        dispatch({ type: "SET_AUDIO_OUTPUT_DEVICE", deviceId: result.deviceId });
      }
      return result;
    },
    [ensureEngine],
  );

  const sendChatMessage = useCallback((text: string): boolean => {
    if (isUnmountedRef.current || !engineRef.current) {
      return false;
    }
    const sent = engineRef.current.sendChatMessage(text);
    if (!sent) {
      return false;
    }
    dispatch({ type: "ADD_CHAT_MESSAGE", message: sent });
    engineRef.current.sendTypingStatus(false);
    return true;
  }, []);

  const setTyping = useCallback((isTyping: boolean): void => {
    if (isUnmountedRef.current || !engineRef.current) {
      return;
    }
    engineRef.current.sendTypingStatus(isTyping);
  }, []);

  const unlockAudio = useCallback(async (): Promise<boolean> => {
    const unlocked = await unlockAudioPlayback(audioElementRef.current);
    if (!isUnmountedRef.current) {
      dispatch({ type: "SET_AUTOPLAY_BLOCKED", blocked: !unlocked });
    }
    return unlocked;
  }, []);

  const clearError = useCallback((): void => {
    dispatch({ type: "CLEAR_ERROR" });
  }, []);

  const audioRef: RefCallback<HTMLAudioElement> = useCallback((node) => {
    audioElementRef.current = node;
    engineRef.current?.attachAudioElement(node);

    if (node) {
      node.muted = speakerMutedRef.current;
      if (remoteStreamRef.current && node.srcObject !== remoteStreamRef.current) {
        node.srcObject = remoteStreamRef.current;
      }
      dispatch({
        type: "SET_AUDIO_OUTPUT_SUPPORT",
        supported: supportsSetSinkId(node),
      });
    }
  }, []);

  // Reconcile audio & connection state when mobile tab returns to foreground
  // without tearing down healthy active calls.
  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }

    const onVisibilityChange = (): void => {
      if (document.visibilityState !== "visible" || isUnmountedRef.current) {
        return;
      }

      const audioEl = audioElementRef.current;
      if (audioEl && audioEl.srcObject && audioEl.paused) {
        void audioEl.play().then(
          () => {
            if (!isUnmountedRef.current) {
              dispatch({ type: "SET_AUTOPLAY_BLOCKED", blocked: false });
            }
          },
          () => {
            if (!isUnmountedRef.current) {
              dispatch({ type: "SET_AUTOPLAY_BLOCKED", blocked: true });
            }
          },
        );
      }

      if (roomIdRef.current !== null && engineRef.current) {
        const snapshot = engineRef.current.getSnapshot();
        const isConnected =
          snapshot.connectionState === "connected" ||
          snapshot.iceConnectionState === "connected" ||
          snapshot.iceConnectionState === "completed";
        if (isConnected && statusRef.current === "reconnecting") {
          clearRecoveryTimers();
          statusRef.current = "in_call";
          dispatch({ type: "CALL_CONNECTED" });
        } else if (
          (snapshot.iceConnectionState === "disconnected" ||
            snapshot.iceConnectionState === "failed") &&
          !hadIceRestartRef.current &&
          socketRef.current?.connected
        ) {
          hadIceRestartRef.current = true;
          void engineRef.current.restartIce();
        }
      } else if (
        wantInQueueRef.current &&
        socketRef.current &&
        !socketRef.current.connected
      ) {
        socketRef.current.connect();
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [clearRecoveryTimers]);

  // Optional presence connection on mount & full cleanup on unmount
  useEffect(() => {
    isUnmountedRef.current = false;

    if (autoConnectForOnlineCount) {
      try {
        const socket = ensureSocket();
        if (!socket.connected) {
          socket.connect();
        }
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Signaling server URL is not configured.";
        console.warn(`[Hello BAU] ${message}`);
        dispatch({
          type: "SET_ERROR",
          error: {
            code: "SIGNALING_ERROR",
            message,
            recoverable: false,
          },
        });
      }
    }

    if (requestMicOnMount) {
      const epoch = sessionEpochRef.current;
      void ensureLocalStream(epoch).catch((error) => {
        if (isUnmountedRef.current || epoch !== sessionEpochRef.current) {
          return;
        }
        const mediaError =
          error instanceof MediaAccessError
            ? error.categorized
            : categorizeMediaError(error);
        dispatch({
          type: "SET_ERROR",
          error: {
            code: "MIC_ERROR",
            message: mediaError.message,
            mediaCategory: mediaError.category,
            recoverable: true,
          },
        });
      });
    }

    return () => {
      isUnmountedRef.current = true;
      sessionEpochRef.current += 1;
      wantInQueueRef.current = false;
      clearRecoveryTimers();

      const socket = socketRef.current;
      if (socket) {
        if (socket.connected) {
          socket.emit("hang_up");
        }
        detachSocketListenersRef.current?.();
        detachSocketListenersRef.current = null;
        socket.disconnect();
        socketRef.current = null;
      }

      engineRef.current?.dispose();
      engineRef.current = null;

      releaseLocalStream();
      remoteStreamRef.current = null;
      roomIdRef.current = null;
    };
  }, [
    autoConnectForOnlineCount,
    clearRecoveryTimers,
    ensureLocalStream,
    ensureSocket,
    releaseLocalStream,
    requestMicOnMount,
  ]);

  return {
    ...state,
    start,
    nextPartner,
    findNew,
    leave,
    toggleMicMute,
    setMicMuted,
    toggleSpeakerMute,
    setSpeakerMuted,
    setAudioOutputDevice,
    sendChatMessage,
    setTyping,
    unlockAudio,
    clearError,
    audioRef,
  };
}
