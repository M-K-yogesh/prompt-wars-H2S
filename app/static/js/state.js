/* state.js — in-memory authenticated user + cached API data (no secrets in localStorage) */

export const state = {
  user: null,
  activeSection: "dashboard",
  dashboard: null,
  matchesByLostId: new Map(),
  notifications: null,
  activeLostId: null,
};

export function setUser(user) {
  state.user = user || null;
  invalidateCache();
}

export function invalidateCache() {
  state.dashboard = null;
  state.matchesByLostId.clear();
  state.notifications = null;
}

export function deriveDisplayNameAndInitials(user) {
  const rawName = (user && user.name) || (user && user.email ? user.email.split("@")[0] : "User");
  const parts = rawName.replace(/[._-]+/g, " ").trim().split(/\s+/).filter(Boolean);
  const initials =
    parts.length >= 2
      ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
      : (rawName.slice(0, 2) || "FI").toUpperCase();
  return { displayName: rawName, initials };
}
