export function classifyTelegramConnectError(error, { online = true } = {}) {
  const raw = String(error?.message || error || "").trim();
  const lower = raw.toLowerCase();

  if (!online || /(offline|network|failed to fetch|websocket|econn|enotfound|timed?\s*out|timeout|socket|disconnected|connection closed)/i.test(lower)) {
    return {
      kind: "offline",
      title: "Telegram offline — showing local data",
      help: "Check your internet connection and tap Retry. Local gallery, Likes, and Work edits remain usable and will sync once connected.",
      showReconnect: false,
      fixLabel: "Reconnect",
    };
  }

  if (/(expired|auth_key|session_revoked|session_expired|user_deactivated|unauthorized|not authorized|401|api_id_invalid|api_hash|not a valid string|invalid session)/i.test(lower)) {
    return {
      kind: "auth",
      title: "Telegram login expired — reconnect needed",
      help: "Your saved Telegram session is no longer active. Tap Reconnect to sign in again with your phone number and Telegram OTP code.",
      showReconnect: true,
      fixLabel: "Reconnect",
    };
  }

  if (/(could not find|bin|json|backup chat|channel|folder)/i.test(lower)) {
    return {
      kind: "channels",
      title: "Telegram backup chats not found",
      help: "Make sure this Telegram account can access your Bin and JSON channels, then tap Choose folders to re-select them.",
      showReconnect: true,
      fixLabel: "Choose folders",
    };
  }

  if (/(flood|too many requests|rate limit)/i.test(lower)) {
    return {
      kind: "flood",
      title: "Telegram temporarily rate-limited",
      help: "Telegram asked this browser to pause briefly. Wait a few seconds and tap Retry — your local data is ready to use.",
      showReconnect: false,
      fixLabel: "Reconnect",
    };
  }

  const clean = raw ? raw.replace(/[.!?]+$/, "") + "." : "";
  return {
    kind: "error",
    title: "Could not connect to Telegram",
    help: clean
      ? `${clean} Showing saved local data — tap Retry or Reconnect if this continues.`
      : "Showing saved local data — tap Retry or Reconnect to sign in again.",
    showReconnect: true,
    fixLabel: "Reconnect",
  };
}
