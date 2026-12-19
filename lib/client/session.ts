"use client";

import { api } from "./api";

/**
 * End the current session and navigate. Guests' accounts (and their chats and files) are
 * deleted, so nothing is left behind; regular accounts are only signed out.
 */
export async function leaveSession(isGuest: boolean, to = "/") {
  if (isGuest) await api("/api/auth/guest", { method: "DELETE" }).catch(() => {});
  await api("/api/auth/logout", { json: {} }).catch(() => {});
  window.location.assign(to);
}
