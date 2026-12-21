import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { TelegramAuthService } from "../server/telegram-auth.js";

function fakeFactory(log) {
  return (session, apiId, apiHash) => ({
    session: { save: () => session || "saved-session" },
    async connect() { log.push(["connect", session]); },
    async disconnect() { log.push(["disconnect"]); },
    async checkAuthorization() { return session === "saved-session"; },
    async sendCode(credentials, phone) { log.push(["sendCode", credentials, phone]); return { phoneCodeHash: "hash", isCodeViaApp: true }; },
    async invoke(request) {
      log.push(["signIn", request.phoneCode]);
      if (request.phoneCode === "0000") throw { errorMessage: "SESSION_PASSWORD_NEEDED" };
      if (request.phoneCode !== "246810") throw { errorMessage: "PHONE_CODE_INVALID" };
    },
    async signInWithPassword(credentials, options) { log.push(["password", credentials.apiId, await options.password()]); },
    async getMe() { return { id: 42n, firstName: "Bean", username: "bean" }; },
    async logOut() { log.push(["logOut"]); },
  });
}

test("Node Telegram auth validates input, handles OTP and 2FA, persists, restores and logs out", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "bean-auth-test-"));
  const sessionFile = path.join(root, "private", "session.json");
  const calls = [];
  const auth = new TelegramAuthService({ sessionFile, clientFactory: fakeFactory(calls) });
  try {
    assert.deepEqual(auth.status(), { phase: "disconnected", connected: false, account: null, delivery: null });
    await assert.rejects(auth.sendCode({ apiId: "x", apiHash: "hash", phone: "+919999999999" }), /API ID/);
    await assert.rejects(auth.sendCode({ apiId: 1, apiHash: "hash", phone: "999" }), /country code/);
    assert.deepEqual(await auth.sendCode({ apiId: 123, apiHash: "secret-hash", phone: "+919999999999" }), { phase: "awaiting_code", delivery: { isCodeViaApp: true, emailRequired: false, emailCodeSent: false } });
    await assert.rejects(auth.verifyCode("12"), /numeric/);
    assert.equal((await auth.verifyCode("0000")).phase, "awaiting_password");
    await assert.rejects(auth.submitPassword(""), /password is required/);
    const connected = await auth.submitPassword("correct horse");
    assert.equal(connected.connected, true);
    assert.equal(connected.account.id, "42");
    assert.equal(connected.account.firstName, "Bean");
    assert.equal(JSON.parse(readFileSync(sessionFile, "utf8")).apiHash, "secret-hash");
    assert.equal(statSync(sessionFile).mode & 0o777, 0o600);
    const restored = new TelegramAuthService({ sessionFile, clientFactory: fakeFactory(calls) });
    assert.equal((await restored.initialize()).connected, true);
    assert.equal((await restored.logout()).phase, "disconnected");
    await assert.rejects(import("node:fs/promises").then(fs => fs.access(sessionFile)), /ENOENT/);
    assert.ok(calls.some(([name]) => name === "logOut"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
