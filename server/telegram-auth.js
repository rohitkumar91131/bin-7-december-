import { mkdir, readFile, rename, rm, writeFile, chmod } from "node:fs/promises";
import path from "node:path";
import { TelegramClient } from "teleproto";
import { StringSession } from "teleproto/sessions";
import { Api } from "teleproto/tl";

function publicUser(user) {
  if (!user) return null;
  return {
    id: String(user.id ?? ""),
    firstName: user.firstName || "",
    lastName: user.lastName || "",
    username: user.username || "",
    phone: user.phone || "",
  };
}

function authError(error) {
  const message = String(error?.errorMessage || error?.message || error || "Telegram sign-in failed");
  if (/SESSION_PASSWORD_NEEDED/i.test(message)) return Object.assign(new Error("Two-step verification password required"), { code: "PASSWORD_REQUIRED" });
  return new Error(message.replace(/\s*\(caused by[^)]*\)/i, ""));
}

export class TelegramAuthService {
  constructor({ sessionFile, clientFactory = (session, apiId, apiHash) => new TelegramClient(new StringSession(session), apiId, apiHash, { connectionRetries: 5 }) }) {
    this.sessionFile = sessionFile;
    this.clientFactory = clientFactory;
    this.client = null;
    this.credentials = null;
    this.pending = null;
    this.account = null;
    this.phase = "disconnected";
    this.codeInfo = null;
  }

  async initialize() {
    let saved;
    try { saved = JSON.parse(await readFile(this.sessionFile, "utf8")); }
    catch (error) { if (error.code === "ENOENT") return this.status(); throw error; }
    if (!Number.isInteger(saved.apiId) || !saved.apiHash || !saved.session) throw new Error("Saved Telegram session file is invalid");
    const client = this.clientFactory(saved.session, saved.apiId, saved.apiHash);
    try {
      await client.connect();
      if (!await client.checkAuthorization()) { await client.disconnect(); return this.status(); }
      this.client = client;
      this.credentials = { apiId: saved.apiId, apiHash: saved.apiHash };
      this.account = publicUser(await client.getMe());
      this.phase = "connected";
      return this.status();
    } catch (error) { await client.disconnect().catch(() => {}); throw authError(error); }
  }

  async sendCode({ apiId, apiHash, phone }) {
    const numericId = Number(apiId);
    const hash = String(apiHash || "").trim();
    const normalizedPhone = String(phone || "").trim();
    if (!Number.isInteger(numericId) || numericId < 1 || !hash) throw new TypeError("Valid Telegram API ID and API hash are required");
    if (!/^\+[1-9]\d{5,14}$/.test(normalizedPhone)) throw new TypeError("Phone number must include country code, for example +91…");
    if (this.client) await this.client.disconnect().catch(() => {});
    const client = this.clientFactory("", numericId, hash);
    try {
      await client.connect();
      const result = await client.sendCode({ apiId: numericId, apiHash: hash }, normalizedPhone);
      this.client = client;
      this.credentials = { apiId: numericId, apiHash: hash };
      this.pending = { phone: normalizedPhone, phoneCodeHash: result.phoneCodeHash };
      this.account = null;
      this.codeInfo = { isCodeViaApp: Boolean(result.isCodeViaApp), emailRequired: Boolean(result.emailRequired), emailCodeSent: Boolean(result.emailCodeSent) };
      this.phase = "awaiting_code";
      return { phase: this.phase, delivery: this.codeInfo };
    } catch (error) { await client.disconnect().catch(() => {}); this.client = null; throw authError(error); }
  }

  async verifyCode(code) {
    if (this.phase !== "awaiting_code" || !this.client || !this.pending) throw new Error("Request a Telegram login code first");
    const value = String(code || "").trim();
    if (!/^\d{4,10}$/.test(value)) throw new TypeError("Enter the numeric Telegram login code");
    try {
      await this.client.invoke(new Api.auth.SignIn({ phoneNumber: this.pending.phone, phoneCodeHash: this.pending.phoneCodeHash, phoneCode: value }));
      return await this.finishLogin();
    } catch (error) {
      if (/SESSION_PASSWORD_NEEDED/i.test(String(error?.errorMessage || error?.message))) {
        this.phase = "awaiting_password";
        return { phase: this.phase, passwordHint: "" };
      }
      throw authError(error);
    }
  }

  async submitPassword(password) {
    if (this.phase !== "awaiting_password" || !this.client || !this.credentials) throw new Error("Telegram two-step password is not expected now");
    const value = String(password || "");
    if (!value) throw new TypeError("Telegram two-step password is required");
    try {
      await this.client.signInWithPassword(this.credentials, { password: async () => value, onError: () => false });
      return await this.finishLogin();
    } catch (error) { throw authError(error); }
  }

  async finishLogin() {
    this.account = publicUser(await this.client.getMe());
    this.phase = "connected";
    this.pending = null;
    this.codeInfo = null;
    await mkdir(path.dirname(this.sessionFile), { recursive: true, mode: 0o700 });
    const temporary = `${this.sessionFile}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify({ apiId: this.credentials.apiId, apiHash: this.credentials.apiHash, session: this.client.session.save() }), { mode: 0o600 });
    await chmod(temporary, 0o600);
    await rename(temporary, this.sessionFile);
    return this.status();
  }

  status() { return { phase: this.phase, connected: this.phase === "connected", account: this.account, delivery: this.codeInfo }; }

  getClient() {
    if (this.phase !== "connected" || !this.client) throw new Error("Connect Telegram before using gallery features");
    return this.client;
  }

  async logout() {
    if (this.client) {
      try { if (this.phase === "connected") await this.client.logOut(); }
      finally { await this.client.disconnect().catch(() => {}); }
    }
    this.client = null; this.credentials = null; this.pending = null; this.account = null; this.codeInfo = null; this.phase = "disconnected";
    await rm(this.sessionFile, { force: true });
    return this.status();
  }
}
