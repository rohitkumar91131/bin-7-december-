# Node-owned Telegram sign-in and session

## Scope

Telegram MTProto sign-in is now represented by a Node service. Express routes call `TelegramAuthService`; EJS/browser code does not get the MTProto client or Telegram session string. The service supports API ID/hash, phone code delivery, login code, Telegram two-step password, saved-session restore and logout.

## API

- `GET /api/v1/auth/status` returns `phase`, `connected`, sanitized account fields and code delivery details.
- `POST /api/v1/auth/code` accepts `{ apiId, apiHash, phone }`, validates inputs and asks Telegram to send a code.
- `POST /api/v1/auth/verify` accepts `{ code }`. A successful code returns connected account info; Telegram 2FA returns phase `awaiting_password`.
- `POST /api/v1/auth/password` accepts `{ password }` and completes 2FA.
- `DELETE /api/v1/auth/session` logs out and removes the saved session file.

The session and API credentials are stored together at `~/.local/share/bean-gallery/telegram-session.json` (under the configured XDG data root), mode `0600` inside an owner-only directory. Writes use a temporary file and atomic rename. The default server bind is loopback only. Passwords and OTP values are not logged or returned.

## Tests

`tests/telegram-auth.test.js` uses an injected fake MTProto client to cover invalid credentials/phone/code/password, OTP flow, 2FA transition, successful sign-in, sanitized account response, session persistence and permissions, session restore, and logout deletion. `tests/api.test.js` exercises the health, gallery and auth HTTP routes, including code, verify, password and logout requests.

Run `npm test`. Live Telegram verification still requires a user's Telegram API credentials and is deliberately not simulated as a successful network login.

## Current boundary

This service provides the server-side auth API, but the current gallery login form still submits to the old browser-side login code. That UI wiring is a separate migration step; no feature is considered fully migrated until its browser Telegram calls are removed and the EJS UI uses these routes.
