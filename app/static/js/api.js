/* api.js — all fetch calls with CSRF header, credentials, and 401 handling */

let onUnauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  onUnauthorizedHandler = fn;
}

export async function request(url, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set("X-Requested-With", "FindIt");

  const resp = await fetch(url, {
    ...options,
    headers,
    credentials: "same-origin",
  });

  const contentType = resp.headers.get("content-type") || "";
  const data = contentType.includes("application/json") ? await resp.json() : null;

  if (!resp.ok) {
    if (resp.status === 401 && onUnauthorizedHandler && !url.startsWith("/api/auth/")) {
      onUnauthorizedHandler();
    }
    let message = `Request failed (${resp.status})`;
    if (data && data.detail) {
      if (typeof data.detail === "string") {
        message = data.detail;
      } else if (Array.isArray(data.detail)) {
        message = data.detail.map((e) => `${(e.loc || []).join(".")}: ${e.msg}`).join("; ");
      }
    }
    const err = new Error(message);
    err.status = resp.status;
    throw err;
  }
  return data;
}

export function fetchHealth() {
  return request("/health");
}

export function fetchDashboard() {
  return request("/api/dashboard");
}

export function submitLostReport(formData) {
  return request("/api/lost", { method: "POST", body: formData });
}

export function submitFoundReport(formData) {
  return request("/api/found", { method: "POST", body: formData });
}

export function fetchMatchesForLost(lostId) {
  return request(`/api/matches/${encodeURIComponent(lostId)}`);
}

export function startVerification(matchId) {
  return request(`/api/matches/${encodeURIComponent(matchId)}/verify/start`, { method: "POST" });
}

export function submitVerificationAnswers(matchId, answers) {
  return request(`/api/matches/${encodeURIComponent(matchId)}/verify/answer`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answers }),
  });
}

export function confirmHandover(matchId) {
  return request(`/api/matches/${encodeURIComponent(matchId)}/handover`, { method: "POST" });
}

export function fetchNotifications() {
  return request("/api/notifications");
}

export function markNotificationRead(notificationId) {
  return request(`/api/notifications/${encodeURIComponent(notificationId)}/read`, {
    method: "PATCH",
  });
}
