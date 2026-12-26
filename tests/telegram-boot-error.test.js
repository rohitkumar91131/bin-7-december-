import test from "node:test";
import assert from "node:assert/strict";
import { classifyTelegramConnectError } from "../src/telegram-boot-error.js";

test("classifies offline and network failures with retry guidance", () => {
  const offline = classifyTelegramConnectError(new Error("WebSocket failed"), { online: false });
  assert.equal(offline.kind, "offline");
  assert.equal(offline.showReconnect, false);
  assert.match(offline.help, /internet/i);

  const timeout = classifyTelegramConnectError(new Error("Connection timed out"), { online: true });
  assert.equal(timeout.kind, "offline");
});

test("classifies expired, invalid, or revoked sessions with Reconnect action", () => {
  const expired = classifyTelegramConnectError(new Error("Saved Telegram login expired. Connect again."));
  assert.equal(expired.kind, "auth");
  assert.equal(expired.showReconnect, true);
  assert.equal(expired.fixLabel, "Reconnect");

  const revoked = classifyTelegramConnectError(new Error("AUTH_KEY_UNREGISTERED"));
  assert.equal(revoked.kind, "auth");

  const invalid = classifyTelegramConnectError(new Error("Not a valid string"));
  assert.equal(invalid.kind, "auth");
});

test("classifies missing backup channels with Choose folders action", () => {
  const missing = classifyTelegramConnectError(new Error("Could not find your Bin and JSON chats"));
  assert.equal(missing.kind, "channels");
  assert.equal(missing.showReconnect, true);
  assert.equal(missing.fixLabel, "Choose folders");
});

test("classifies flood wait and unknown errors cleanly", () => {
  const flood = classifyTelegramConnectError(new Error("FLOOD_WAIT_30"));
  assert.equal(flood.kind, "flood");
  assert.equal(flood.showReconnect, false);

  const other = classifyTelegramConnectError(new Error("Unexpected MTProto glitch"));
  assert.equal(other.kind, "error");
  assert.equal(other.showReconnect, true);
  assert.match(other.help, /Unexpected MTProto glitch/);
});
