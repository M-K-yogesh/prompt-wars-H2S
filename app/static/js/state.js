/* state.js — current user contact + cached API data */

const STORAGE_KEY = "findit_contact";

export const state = {
  contact: "",
  activeSection: "dashboard",
  dashboard: null,
  matchesByLostId: new Map(),
  notifications: null,
  activeLostId: null,
};

export function loadSavedContact() {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY) || "";
    state.contact = saved.trim();
  } catch (_) {
    state.contact = "";
  }
  return state.contact;
}

export function saveContact(contact) {
  const cleaned = (contact || "").trim();
  state.contact = cleaned;
  state.dashboard = null;
  state.matchesByLostId.clear();
  state.notifications = null;
  try {
    if (cleaned) {
      window.localStorage.setItem(STORAGE_KEY, cleaned);
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch (_) {
    // Ignore storage errors in restricted contexts
  }
}

export function invalidateCache() {
  state.dashboard = null;
  state.matchesByLostId.clear();
  state.notifications = null;
}

export function deriveDisplayNameAndInitials(contact, reports = []) {
  const namedReport = (reports || []).find((r) => r.reporter_name);
  const rawName = namedReport ? namedReport.reporter_name : (contact || "Guest").split("@")[0];
  const parts = rawName.replace(/[._-]+/g, " ").trim().split(/\s+/).filter(Boolean);
  const initials =
    parts.length >= 2
      ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
      : (rawName.slice(0, 2) || "FI").toUpperCase();
  const displayName = parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(" ");
  return { displayName: displayName || "User", initials };
}
