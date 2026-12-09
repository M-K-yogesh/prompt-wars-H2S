/* app.js — auth-gated SPA navigation, focus management, form validation, and event wiring */
import * as api from "./api.js";
import * as auth from "./auth.js";
import {
  deriveDisplayNameAndInitials,
  invalidateCache,
  setUser,
  state,
} from "./state.js";
import {
  el,
  renderDashboardReports,
  renderMatchCard,
  renderNotificationsList,
  renderVerificationPanel,
} from "./render.js";

const SECTION_TITLES = {
  dashboard: "FindIt — Dashboard",
  "my-matches": "FindIt — My Matches",
  "report-lost": "FindIt — Report Lost Item",
  "report-found": "FindIt — Report Found Item",
  verification: "FindIt — Ownership Verification",
  notifications: "FindIt — Notifications",
};

const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

const primaryNav = document.getElementById("primary-nav");
const navButtons = Array.from(document.querySelectorAll(".nav-btn"));
const sections = Array.from(document.querySelectorAll(".view-section"));
const authView = document.getElementById("auth-view");
const logoutBtn = document.getElementById("btn-logout");
const statusBanner = document.getElementById("status-banner");
const errorBanner = document.getElementById("error-banner");
const notifBadge = document.getElementById("notif-badge");

let authMode = "login";

function showBanner(type, message) {
  statusBanner.hidden = true;
  errorBanner.hidden = true;
  if (type === "error") {
    errorBanner.textContent = message;
    errorBanner.hidden = false;
  } else {
    statusBanner.className = `banner ${type === "success" ? "banner-success" : "banner-info"}`;
    statusBanner.textContent = message;
    statusBanner.hidden = false;
  }
}

function clearBanners() {
  statusBanner.hidden = true;
  errorBanner.hidden = true;
}

function updateBadge(count) {
  if (count > 0) {
    notifBadge.textContent = String(count);
    notifBadge.hidden = false;
  } else {
    notifBadge.hidden = true;
  }
}

function defaultLocalDatetime() {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
}

function toIsoUtc(localVal) {
  const d = new Date(localVal);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function setFieldError(input, errorId, message) {
  const errEl = document.getElementById(errorId);
  if (!errEl) return;
  if (message) {
    errEl.textContent = message;
    errEl.hidden = false;
    input.setAttribute("aria-invalid", "true");
  } else {
    errEl.textContent = "";
    errEl.hidden = true;
    input.removeAttribute("aria-invalid");
  }
}

function setAuthMode(mode) {
  authMode = mode;
  const isRegister = mode === "register";
  const tabLogin = document.getElementById("tab-login");
  const tabReg = document.getElementById("tab-register");
  tabLogin.classList.toggle("is-active", !isRegister);
  tabLogin.setAttribute("aria-selected", String(!isRegister));
  tabReg.classList.toggle("is-active", isRegister);
  tabReg.setAttribute("aria-selected", String(isRegister));

  const nameField = document.getElementById("auth-name-field");
  const nameInput = document.getElementById("auth-name");
  nameField.hidden = !isRegister;
  nameInput.required = isRegister;
  if (isRegister) nameInput.setAttribute("aria-required", "true");
  else nameInput.removeAttribute("aria-required");

  const pwInput = document.getElementById("auth-password");
  pwInput.setAttribute("autocomplete", isRegister ? "new-password" : "current-password");

  const heading = document.getElementById("heading-auth");
  heading.textContent = isRegister ? "Create your account" : "Log in to FindIt";
  document.getElementById("btn-auth-submit").textContent = isRegister ? "Create account" : "Log in";
  document.title = isRegister ? "FindIt — Create Account" : "FindIt — Log In";
  document.getElementById("auth-error-summary").hidden = true;
  heading.focus();
}

function showAuthView(expiredMessage = "") {
  setUser(null);
  primaryNav.hidden = true;
  logoutBtn.hidden = true;
  sections.forEach((s) => {
    s.hidden = true;
  });
  authView.hidden = false;
  updateBadge(0);
  setAuthMode("login");
  if (expiredMessage) {
    showBanner("error", expiredMessage);
  }
}

function showAppView(user) {
  setUser(user);
  authView.hidden = true;
  primaryNav.hidden = false;
  logoutBtn.hidden = false;
  switchSection("dashboard");
}

function switchSection(sectionName) {
  state.activeSection = sectionName;
  clearBanners();
  document.title = SECTION_TITLES[sectionName] || "FindIt";

  navButtons.forEach((btn) => {
    const active = btn.dataset.section === sectionName;
    btn.classList.toggle("is-active", active);
    if (active) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });

  sections.forEach((sec) => {
    sec.hidden = sec.id !== `section-${sectionName}`;
  });

  const heading = document.querySelector(`#section-${sectionName} h1`);
  if (heading) heading.focus();

  if (!state.user) return;
  if (sectionName === "dashboard") loadDashboard();
  else if (sectionName === "my-matches") loadMyMatchesSection();
  else if (sectionName === "notifications") loadNotificationsSection();
}

async function loadDashboard(force = false) {
  if (!state.user) return;
  try {
    if (!state.dashboard || force) {
      state.dashboard = await api.fetchDashboard();
    }
    const dash = state.dashboard;
    const { displayName, initials } = deriveDisplayNameAndInitials(state.user);

    document.getElementById("hero-avatar").textContent = initials;
    document.getElementById("heading-dashboard").textContent = `Welcome back, ${displayName}`;
    document.getElementById("hero-subtitle").textContent =
      dash.kpis.active_reports > 0
        ? `You have ${dash.kpis.active_reports} active report(s) and ${dash.unread_count} unread alert(s).`
        : "No active reports yet. Report a lost or found item anytime.";

    document.getElementById("kpi-active").textContent = String(dash.kpis.active_reports);
    document.getElementById("kpi-matches").textContent = String(dash.kpis.matches_found);
    document.getElementById("kpi-handover").textContent = String(dash.kpis.ready_for_handover);
    document.getElementById("kpi-reunited").textContent = String(dash.kpis.items_reunited);
    updateBadge(dash.unread_count);

    renderDashboardReports(document.getElementById("dashboard-reports"), dash.reports, (lostId) => {
      document.getElementById("matches-lost-id").value = String(lostId);
      state.activeLostId = lostId;
      switchSection("my-matches");
    });

    renderNotificationsList(
      document.getElementById("dashboard-alerts"),
      dash.notifications,
      handleMarkRead,
      5
    );
  } catch (err) {
    showBanner("error", err.message);
  }
}

async function loadMyMatchesSection() {
  const selector = document.getElementById("matches-lost-selector");
  selector.replaceChildren();
  if (state.dashboard && state.dashboard.reports) {
    const lostReports = state.dashboard.reports.filter((r) => r.type === "lost");
    lostReports.forEach((r) => {
      const chip = el("button", "btn btn-secondary btn-sm", `#${r.id}: ${r.title}`);
      chip.type = "button";
      chip.addEventListener("click", () => {
        document.getElementById("matches-lost-id").value = String(r.id);
        fetchAndRenderMatches(r.id);
      });
      selector.appendChild(chip);
    });
  }

  const targetId = document.getElementById("matches-lost-id").value.trim() || state.activeLostId;
  if (targetId) {
    await fetchAndRenderMatches(Number(targetId));
  }
}

async function fetchAndRenderMatches(lostId) {
  const container = document.getElementById("matches-container");
  const filterText = (document.getElementById("matches-filter").value || "").trim().toLowerCase();
  try {
    let matches = state.matchesByLostId.get(lostId);
    if (!matches) {
      matches = await api.fetchMatchesForLost(lostId);
      state.matchesByLostId.set(lostId, matches);
    }
    const filtered = filterText
      ? matches.filter((m) => {
          const f = m.found_item || {};
          return `${f.title || ""} ${f.location || ""} ${f.description || ""}`
            .toLowerCase()
            .includes(filterText);
        })
      : matches;

    container.replaceChildren();
    if (!filtered.length) {
      container.appendChild(el("p", "empty-state", `No matches found for Lost Item #${lostId}.`));
      return;
    }
    filtered.forEach((m) => {
      container.appendChild(
        renderMatchCard(m, {
          onVerify: (matchId) => {
            document.getElementById("verify-match-id").value = String(matchId);
            switchSection("verification");
            loadVerification(matchId);
          },
          onHandover: handleConfirmPickup,
        })
      );
    });
  } catch (err) {
    showBanner("error", err.message);
  }
}

async function loadVerification(matchId) {
  const panel = document.getElementById("verification-panel");
  try {
    const data = await api.startVerification(matchId);
    renderVerificationPanel(panel, data, {
      onSubmitAnswers: async (id, answers, form, btn) => {
        btn.disabled = true;
        btn.textContent = "Evaluating…";
        try {
          const res = await api.submitVerificationAnswers(id, answers);
          invalidateCache();
          if (res.result === "verified") {
            showBanner("success", `Verified (${Math.round(res.confidence * 100)}% confidence). You can now confirm pickup.`);
            await loadVerification(id);
          } else if (res.remaining_attempts <= 0) {
            showBanner("error", "Verification locked after 3 failed attempts.");
            await loadVerification(id);
          } else {
            showBanner(
              "error",
              `Not verified (${Math.round(res.confidence * 100)}% confidence). ${res.remaining_attempts} attempt(s) remaining.`
            );
            await loadVerification(id);
          }
        } catch (err) {
          showBanner("error", err.message);
        } finally {
          btn.disabled = false;
          btn.textContent = "Submit Answers";
        }
      },
      onConfirmPickup: handleConfirmPickup,
    });
  } catch (err) {
    showBanner("error", err.message);
  }
}

async function handleConfirmPickup(matchId) {
  try {
    const ho = await api.confirmHandover(matchId);
    invalidateCache();
    showBanner("success", `${ho.message} Owner: ${ho.owner_contact} | Finder: ${ho.finder_contact}`);
    if (state.activeSection === "dashboard") await loadDashboard(true);
    else if (state.activeSection === "verification") await loadVerification(matchId);
  } catch (err) {
    showBanner("error", err.message);
  }
}

async function loadNotificationsSection(force = false) {
  if (!state.user) return;
  try {
    if (!state.notifications || force) {
      state.notifications = await api.fetchNotifications();
    }
    const unread = state.notifications.filter((n) => !n.read).length;
    updateBadge(unread);
    renderNotificationsList(
      document.getElementById("notifications-list"),
      state.notifications,
      handleMarkRead
    );
  } catch (err) {
    showBanner("error", err.message);
  }
}

async function handleMarkRead(notificationId) {
  try {
    await api.markNotificationRead(notificationId);
    invalidateCache();
    if (state.activeSection === "dashboard") await loadDashboard(true);
    else await loadNotificationsSection(true);
  } catch (err) {
    showBanner("error", err.message);
  }
}

function wireImagePreview(inputId, previewId, errorId) {
  const input = document.getElementById(inputId);
  const preview = document.getElementById(previewId);
  input.addEventListener("change", () => {
    setFieldError(input, errorId, "");
    preview.hidden = true;
    const file = input.files && input.files[0];
    if (!file) return;

    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setFieldError(input, errorId, "Only JPEG, PNG, or WebP images are allowed.");
      input.value = "";
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setFieldError(input, errorId, "Image must be 3 MB or smaller.");
      input.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      preview.src = String(reader.result || "");
      preview.hidden = false;
    };
    reader.readAsDataURL(file);
  });
}

function validateFormFields(form, fieldIds) {
  let firstInvalid = null;
  let valid = true;
  fieldIds.forEach((id) => {
    const inp = document.getElementById(id);
    if (!inp) return;
    if (!inp.checkValidity()) {
      setFieldError(inp, `${id}-error`, inp.validationMessage || "This field is required.");
      if (!firstInvalid) firstInvalid = inp;
      valid = false;
    } else {
      setFieldError(inp, `${id}-error`, "");
    }
  });
  if (firstInvalid) firstInvalid.focus();
  return valid && form.checkValidity();
}

async function handleReportSubmit(form, fieldIds, submitBtn, idleLabel, submitFn, resultId, typeLabel) {
  clearBanners();
  if (!validateFormFields(form, fieldIds)) {
    showBanner("error", "Please fix the highlighted form errors.");
    return;
  }

  const fd = new FormData(form);
  fd.set("event_time", toIsoUtc(fd.get("event_time")));
  const fileInput = form.querySelector('input[type="file"]');
  if (fileInput && (!fileInput.files || fileInput.files.length === 0)) {
    fd.delete("image");
  }

  submitBtn.disabled = true;
  submitBtn.textContent = "Submitting…";
  try {
    const res = await submitFn(fd);
    invalidateCache();

    const resultBox = document.getElementById(resultId);
    resultBox.replaceChildren(
      el("h2", "item-title", `${typeLabel} Report #${res.item.id} Submitted`),
      el("p", "", `Status: ${res.item.status} | Matches found: ${(res.matches || []).length}`)
    );
    resultBox.hidden = false;
    showBanner("success", `${typeLabel} report #${res.item.id} saved and matched.`);
    await loadDashboard(true);
  } catch (err) {
    showBanner("error", err.message);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = idleLabel;
  }
}

// Auth event wiring
document.getElementById("tab-login").addEventListener("click", () => setAuthMode("login"));
document.getElementById("tab-register").addEventListener("click", () => setAuthMode("register"));

document.getElementById("btn-toggle-pw").addEventListener("click", (e) => {
  const pwInput = document.getElementById("auth-password");
  const btn = e.currentTarget;
  const showing = pwInput.type === "text";
  pwInput.type = showing ? "password" : "text";
  btn.textContent = showing ? "Show" : "Hide";
  btn.setAttribute("aria-pressed", String(!showing));
  btn.setAttribute("aria-label", showing ? "Show password" : "Hide password");
});

document.getElementById("form-auth").addEventListener("submit", async (e) => {
  e.preventDefault();
  const errSummary = document.getElementById("auth-error-summary");
  errSummary.hidden = true;

  const fields = authMode === "register" ? ["auth-name", "auth-email", "auth-password"] : ["auth-email", "auth-password"];
  if (!validateFormFields(e.currentTarget, fields)) return;

  const submitBtn = document.getElementById("btn-auth-submit");
  const idleText = authMode === "register" ? "Create account" : "Log in";
  submitBtn.disabled = true;
  submitBtn.textContent = "Please wait…";

  try {
    const email = document.getElementById("auth-email").value.trim();
    const password = document.getElementById("auth-password").value;
    const user =
      authMode === "register"
        ? await auth.register(document.getElementById("auth-name").value.trim(), email, password)
        : await auth.login(email, password);
    document.getElementById("auth-password").value = "";
    showAppView(user);
  } catch (err) {
    errSummary.textContent = err.message;
    errSummary.hidden = false;
    errSummary.focus();
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = idleText;
  }
});

document.getElementById("btn-demo-login").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const errSummary = document.getElementById("auth-error-summary");
  errSummary.hidden = true;
  btn.disabled = true;
  btn.textContent = "Signing in…";
  try {
    const user = await auth.demoLogin();
    showAppView(user);
  } catch (err) {
    errSummary.textContent = err.message;
    errSummary.hidden = false;
    errSummary.focus();
  } finally {
    btn.disabled = false;
    btn.textContent = "Try demo account";
  }
});

logoutBtn.addEventListener("click", async () => {
  try {
    await auth.logout();
  } catch (_) {
    // Clear UI state regardless
  }
  showAuthView();
});

// App navigation & form wiring
navButtons.forEach((btn) => {
  btn.addEventListener("click", () => switchSection(btn.dataset.section));
});

document.getElementById("btn-hero-lost").addEventListener("click", () => switchSection("report-lost"));
document.getElementById("btn-hero-found").addEventListener("click", () => switchSection("report-found"));
document.getElementById("btn-view-all-alerts").addEventListener("click", () => switchSection("notifications"));
document.getElementById("btn-refresh-dashboard").addEventListener("click", () => loadDashboard(true));
document.getElementById("btn-refresh-notifs").addEventListener("click", () => loadNotificationsSection(true));

document.getElementById("lost-time").value = defaultLocalDatetime();
document.getElementById("found-time").value = defaultLocalDatetime();

wireImagePreview("lost-image", "lost-image-preview", "lost-image-error");
wireImagePreview("found-image", "found-image-preview", "found-image-error");

document.getElementById("form-lost").addEventListener("submit", (e) => {
  e.preventDefault();
  handleReportSubmit(
    e.currentTarget,
    ["lost-title", "lost-category", "lost-description", "lost-location", "lost-time"],
    document.getElementById("btn-submit-lost"),
    "Submit Lost Report",
    api.submitLostReport,
    "lost-result",
    "Lost"
  );
});

document.getElementById("form-found").addEventListener("submit", (e) => {
  e.preventDefault();
  handleReportSubmit(
    e.currentTarget,
    ["found-title", "found-category", "found-description", "found-hidden", "found-location", "found-time", "found-image"],
    document.getElementById("btn-submit-found"),
    "Submit Found Report",
    api.submitFoundReport,
    "found-result",
    "Found"
  );
});

document.getElementById("form-lookup-matches").addEventListener("submit", (e) => {
  e.preventDefault();
  const lostId = document.getElementById("matches-lost-id").value.trim();
  if (lostId) fetchAndRenderMatches(Number(lostId));
});

let filterTimer = null;
document.getElementById("matches-filter").addEventListener("input", () => {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(() => {
    const lostId = document.getElementById("matches-lost-id").value.trim() || state.activeLostId;
    if (lostId) fetchAndRenderMatches(Number(lostId));
  }, 200);
});

document.getElementById("form-start-verify").addEventListener("submit", (e) => {
  e.preventDefault();
  const matchId = document.getElementById("verify-match-id").value.trim();
  if (matchId) loadVerification(Number(matchId));
});

api.setUnauthorizedHandler(() => {
  showAuthView("Your session expired. Please log in again.");
});

api
  .fetchHealth()
  .then((h) => {
    document.getElementById("ai-mode-badge").textContent =
      h.ai_mode === "gemini" ? `AI: ${h.gemini_model}` : "AI: Fallback Mode";
  })
  .catch(() => {
    document.getElementById("ai-mode-badge").textContent = "Offline";
  });

auth
  .getMe()
  .then((user) => showAppView(user))
  .catch(() => showAuthView());
