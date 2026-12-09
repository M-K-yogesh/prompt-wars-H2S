/* api.js — all fetch calls and error handling */

async function request(url, options = {}) {
  const resp = await fetch(url, options);
  const contentType = resp.headers.get("content-type") || "";
  const data = contentType.includes("application/json") ? await resp.json() : null;

  if (!resp.ok) {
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

export function fetchDashboard(contact) {
  return request(`/api/dashboard?contact=${encodeURIComponent(contact)}`);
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

export function fetchNotifications(contact) {
  return request(`/api/notifications?contact=${encodeURIComponent(contact)}`);
}

export function markNotificationRead(notificationId) {
  return request(`/api/notifications/${encodeURIComponent(notificationId)}/read`, {
    method: "PATCH",
  });
}
