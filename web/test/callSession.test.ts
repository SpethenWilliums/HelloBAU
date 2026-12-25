import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  INITIAL_CALL_SESSION_STATE,
  callSessionReducer,
  canFindNewPartner,
  canLeaveCall,
  canStartCall,
  canSwitchPartner,
} from "../src/lib/call/index.js";
import { resolveSignalingUrl } from "../src/lib/signaling/client.js";

describe("signaling.resolveSignalingUrl", () => {
  it("defaults to localhost:4000 in development and strips trailing slashes", () => {
    assert.equal(
      resolveSignalingUrl(undefined, { signalingUrl: undefined, isProduction: false }),
      "http://localhost:4000",
    );
    assert.equal(
      resolveSignalingUrl("https://signal.hellobau.onrender.com///", {
        isProduction: true,
      }),
      "https://signal.hellobau.onrender.com",
    );
  });

  it("throws when missing in production or invalid protocol", () => {
    assert.throws(
      () => resolveSignalingUrl(undefined, { signalingUrl: "", isProduction: true }),
      /NEXT_PUBLIC_SIGNALING_URL/,
    );
    assert.throws(
      () => resolveSignalingUrl("ftp://invalid.example.com"),
      /Unsupported signaling URL protocol/,
    );
  });
});

describe("call state machine guards", () => {
  it("enforces valid transitions per call status", () => {
    assert.equal(canStartCall("idle"), true);
    assert.equal(canStartCall("partner_left"), true);
    assert.equal(canStartCall("searching"), false);
    assert.equal(canStartCall("in_call"), false);
    assert.equal(canStartCall("connecting"), false);

    assert.equal(canSwitchPartner("in_call"), true);
    assert.equal(canSwitchPartner("reconnecting"), true);
    assert.equal(canSwitchPartner("searching"), true);
    assert.equal(canSwitchPartner("idle"), false);
    assert.equal(canSwitchPartner("partner_left"), false);

    assert.equal(canFindNewPartner("partner_left"), true);
    assert.equal(canFindNewPartner("idle"), true);
    assert.equal(canFindNewPartner("in_call"), false);

    assert.equal(canLeaveCall("idle"), false);
    assert.equal(canLeaveCall("searching"), true);
    assert.equal(canLeaveCall("in_call"), true);
    assert.equal(canLeaveCall("partner_left"), true);
  });
});

describe("callSessionReducer", () => {
  it("walks cleanly through full call lifecycle and resets without stale room state", () => {
    let state = INITIAL_CALL_SESSION_STATE;

    state = callSessionReducer(state, { type: "SET_ONLINE_COUNT", count: 14 });
    assert.equal(state.onlineCount, 14);

    state = callSessionReducer(state, { type: "QUEUE_JOINED", position: 1 });
    assert.equal(state.status, "searching");
    assert.equal(state.queuePosition, 1);
    assert.equal(state.roomId, null);

    state = callSessionReducer(state, { type: "MATCHED", roomId: "room-42" });
    assert.equal(state.status, "connecting");
    assert.equal(state.roomId, "room-42");
    assert.equal(state.queuePosition, null);

    state = callSessionReducer(state, {
      type: "WEBRTC_SNAPSHOT",
      snapshot: {
        connectionState: "connected",
        iceConnectionState: "connected",
        iceGatheringState: "complete",
        signalingState: "stable",
        encryptionState: "encrypted",
        isMicMuted: true,
        isSpeakerMuted: false,
        audioOutputDeviceId: "spk-1",
        hasLocalTrack: true,
        hasRemoteTrack: true,
        isDataChannelOpen: true,
        isDisposed: false,
      },
    });
    assert.equal(state.encryptionState, "encrypted");
    assert.equal(state.isMicMuted, true);
    assert.equal(state.audioOutputDeviceId, "spk-1");
    assert.equal(state.isDataChannelOpen, true);

    state = callSessionReducer(state, { type: "SET_PARTNER_TYPING", isTyping: true });
    assert.equal(state.isPartnerTyping, true);

    state = callSessionReducer(state, {
      type: "ADD_CHAT_MESSAGE",
      message: { id: "m1", sender: "partner", text: "Hello!", sentAt: 100 },
    });
    assert.equal(state.messages.length, 1);
    assert.equal(state.isPartnerTyping, false);

    state = callSessionReducer(state, { type: "CALL_CONNECTED" });
    assert.equal(state.status, "in_call");

    state = callSessionReducer(state, { type: "RECONNECTING" });
    assert.equal(state.status, "reconnecting");

    state = callSessionReducer(state, { type: "PARTNER_LEFT", reason: "next" });
    assert.equal(state.status, "partner_left");
    assert.equal(state.roomId, null);
    assert.equal(state.partnerLeaveReason, "next");
    assert.equal(state.encryptionState, "inactive");
    assert.equal(state.connectionState, "closed");
    assert.equal(state.isDataChannelOpen, false);
    assert.equal(state.messages.length, 0);
    assert.equal(state.onlineCount, 14);

    state = callSessionReducer(state, { type: "RESET_TO_IDLE" });
    assert.equal(state.status, "idle");
    assert.equal(state.partnerLeaveReason, null);
    assert.equal(state.isMicMuted, false);
    assert.equal(state.onlineCount, 14);
  });

  it("never drops onlineCount below zero and preserves mic mute when requested on reset", () => {
    let state = callSessionReducer(INITIAL_CALL_SESSION_STATE, {
      type: "SET_ONLINE_COUNT",
      count: -3,
    });
    assert.equal(state.onlineCount, 0);

    state = callSessionReducer(state, { type: "SET_MIC_MUTED", muted: true });
    state = callSessionReducer(state, {
      type: "RESET_TO_IDLE",
      preserveMicMute: true,
    });
    assert.equal(state.isMicMuted, true);
  });
});
