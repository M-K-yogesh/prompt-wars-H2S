/* FindIt accessible SPA client — zero inline HTML injection (textContent only) */

(function () {
  "use strict";

  const state = {
    activeSection: "report-lost",
    activeContact: "",
    activeMatchId: null,
  };

  const navButtons = Array.from(document.querySelectorAll(".nav-btn"));
  const sections = Array.from(document.querySelectorAll(".view-section"));
  const statusBanner = document.getElementById("status-banner");
  const errorBanner = document.getElementById("error-banner");
  const activeContactInput = document.getElementById("active-contact");
  const aiModeBadge = document.getElementById("ai-mode-badge");
  const notifBadge = document.getElementById("notif-badge");

  function showStatus(message) {
    errorBanner.hidden = true;
    statusBanner.textContent = message;
    statusBanner.hidden = false;
  }

  function showError(message) {
    statusBanner.hidden = true;
    errorBanner.textContent = message;
    errorBanner.hidden = false;
  }

  function clearBanners() {
    statusBanner.hidden = true;
    errorBanner.hidden = true;
  }

  function setActiveContact(contact) {
    const cleaned = (contact || "").trim();
    if (!cleaned) return;
    state.activeContact = cleaned;
    if (activeContactInput.value !== cleaned) activeContactInput.value = cleaned;
    const matchesContact = document.getElementById("matches-contact");
    const notifContact = document.getElementById("notif-contact");
    if (matchesContact && !matchesContact.value) matchesContact.value = cleaned;
    if (notifContact && !notifContact.value) notifContact.value = cleaned;
    refreshNotificationBadge();
  }

  function switchSection(sectionName) {
    state.activeSection = sectionName;
    clearBanners();

    navButtons.forEach((btn) => {
      const isMatch = btn.dataset.section === sectionName;
      btn.classList.toggle("is-active", isMatch);
      if (isMatch) {
        btn.setAttribute("aria-current", "page");
      } else {
        btn.removeAttribute("aria-current");
      }
    });

    sections.forEach((sec) => {
      sec.hidden = sec.id !== `section-${sectionName}`;
    });

    const targetHeading = document.querySelector(`#section-${sectionName} h2`);
    if (targetHeading) {
      targetHeading.setAttribute("tabindex", "-1");
      targetHeading.focus({ preventScroll: false });
    }
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function formatDate(isoStr) {
    if (!isoStr) return "Unknown time";
    const d = new Date(isoStr);
    return Number.isNaN(d.getTime()) ? String(isoStr) : d.toLocaleString();
  }

  function defaultLocalDatetime() {
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    return now.toISOString().slice(0, 16);
  }

  function toIsoUtc(localVal) {
    if (!localVal) return new Date().toISOString();
    const d = new Date(localVal);
    return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
  }

  async function apiFetch(url, options = {}) {
    const resp = await fetch(url, options);
    let data = null;
    const contentType = resp.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      data = await resp.json();
    }
    if (!resp.ok) {
      let detail = `Request failed (${resp.status})`;
      if (data && data.detail) {
        if (typeof data.detail === "string") {
          detail = data.detail;
        } else if (Array.isArray(data.detail)) {
          detail = data.detail.map((e) => `${(e.loc || []).join(".")}: ${e.msg}`).join("; ");
        }
      }
      throw new Error(detail);
    }
    return data;
  }

  function setButtonLoading(btn, isLoading, loadingText, idleText) {
    btn.disabled = isLoading;
    btn.setAttribute("aria-busy", String(isLoading));
    btn.textContent = isLoading ? loadingText : idleText;
  }

  function buildStatusTag(status) {
    const upper = String(status || "REPORTED").toUpperCase();
    let extra = "";
    if (upper === "VERIFIED" || upper === "RETURNED") extra = " tag-verified";
    else if (upper === "VERIFYING") extra = " tag-verifying";
    return el("span", `tag${extra}`, upper);
  }

  function renderMatchCard(match) {
    const card = el("article", "match-card");
    const header = el("div", "match-header");
    const title = el(
      "h3",
      "item-title",
      `Match #${match.id} — Score: ${Math.round(match.score)} / 100`
    );
    header.appendChild(title);
    header.appendChild(buildStatusTag(match.status));
    card.appendChild(header);

    const found = match.found_item;
    if (found) {
      const summary = el(
        "p",
        "",
        `Found Item #${found.id}: ${found.title} (${found.category}) — ${found.description}`
      );
      card.appendChild(summary);

      const meta = el("div", "meta-row");
      meta.appendChild(el("span", "", `Location: ${found.location}`));
      meta.appendChild(el("span", "", `Time: ${formatDate(found.event_time)}`));
      card.appendChild(meta);

      if (found.image_url) {
        const img = document.createElement("img");
        img.src = found.image_url;
        img.alt = `Photo of found item: ${found.title}`;
        img.className = "item-thumb";
        card.appendChild(img);
      }
    }

    if (match.breakdown) {
      const grid = el("div", "breakdown-grid");
      Object.entries(match.breakdown).forEach(([factor, info]) => {
        const row = el("div", "factor-row");
        const label = el("div", "factor-label");
        label.appendChild(el("span", "", `${factor} (${info.weight}%)`));
        label.appendChild(el("span", "", `${info.weighted_points} pts — ${info.reason}`));
        row.appendChild(label);

        const track = el("div", "progress-track");
        const fill = el("div", "progress-fill");
        fill.style.width = `${Math.max(0, Math.min(100, Number(info.factor_score) || 0))}%`;
        track.appendChild(fill);
        row.appendChild(track);
        grid.appendChild(row);
      });
      card.appendChild(grid);
    }

    const actions = el("div", "form-actions");
    if (match.status === "MATCHED" || match.status === "VERIFYING") {
      const verifyBtn = el("button", "btn btn-primary", "Verify Ownership");
      verifyBtn.type = "button";
      verifyBtn.addEventListener("click", () => {
        document.getElementById("verify-match-id").value = String(match.id);
        switchSection("verification");
        loadVerificationQuestions(match.id);
      });
      actions.appendChild(verifyBtn);
    }
    if (match.status === "VERIFIED") {
      const handoverBtn = el("button", "btn btn-primary", "Arrange Handover");
      handoverBtn.type = "button";
      handoverBtn.addEventListener("click", () => completeHandover(match.id));
      actions.appendChild(handoverBtn);
    }
    card.appendChild(actions);
    return card;
  }

  function renderReportOutcome(container, payload, typeLabel) {
    container.innerHTML = "";
    const item = payload.item;
    const heading = el("h3", "", `${typeLabel} Report #${item.id} Submitted`);
    container.appendChild(heading);

    const meta = el("div", "meta-row");
    meta.appendChild(el("span", "", `Category: ${item.category}`));
    meta.appendChild(el("span", "", `Status: ${item.status}`));
    meta.appendChild(
      el("span", "", `AI Analysis: ${(item.attributes && item.attributes.analysis_source) || "fallback"}`)
    );
    container.appendChild(meta);

    if (item.attributes) {
      const attrText = `Extracted — Color: ${item.attributes.color || "unknown"}, Brand: ${
        item.attributes.brand || "unknown"
      }, Material: ${item.attributes.material || "unknown"}`;
      container.appendChild(el("p", "", attrText));
    }

    if (item.image_url) {
      const img = document.createElement("img");
      img.src = item.image_url;
      img.alt = `Uploaded photo of ${item.title}`;
      img.className = "item-thumb";
      container.appendChild(img);
    }

    const matches = payload.matches || [];
    if (matches.length > 0) {
      container.appendChild(el("h4", "", `Found ${matches.length} Potential Match(es):`));
      matches.forEach((m) => container.appendChild(renderMatchCard(m)));
    } else {
      container.appendChild(
        el("p", "", "No automatic matches crossed the threshold yet. We will notify you when a match arrives.")
      );
    }
    container.hidden = false;
  }

  async function submitReportForm(form, endpoint, btn, idleLabel, resultContainer, typeLabel) {
    clearBanners();
    if (!form.reportValidity()) {
      showError("Please complete all required fields correctly.");
      return;
    }

    const fd = new FormData(form);
    const localTime = fd.get("event_time");
    fd.set("event_time", toIsoUtc(localTime));
    if (!fd.get("category")) fd.delete("category");
    const fileInput = form.querySelector('input[type="file"]');
    if (fileInput && (!fileInput.files || fileInput.files.length === 0)) {
      fd.delete("image");
    }

    const contact = fd.get("reporter_contact");
    setButtonLoading(btn, true, "Analyzing & Matching…", idleLabel);
    try {
      const data = await apiFetch(endpoint, { method: "POST", body: fd });
      setActiveContact(String(contact || ""));
      renderReportOutcome(resultContainer, data, typeLabel);
      showStatus(`${typeLabel} report #${data.item.id} processed successfully.`);
      refreshNotificationBadge();
    } catch (err) {
      showError(err.message);
    } finally {
      setButtonLoading(btn, false, "Analyzing & Matching…", idleLabel);
    }
  }

  async function loadLostItems(contact) {
    const listContainer = document.getElementById("lost-items-list");
    const matchesContainer = document.getElementById("matches-container");
    listContainer.innerHTML = "";
    matchesContainer.innerHTML = "";

    const params = new URLSearchParams({ type: "lost" });
    if (contact) params.set("contact", contact);

    try {
      const items = await apiFetch(`/api/items?${params.toString()}`);
      if (!items.length) {
        listContainer.appendChild(el("p", "", "No lost reports found for that filter."));
        return;
      }
      items.forEach((item) => {
        const card = el("article", "item-card");
        const header = el("div", "item-header");
        header.appendChild(el("h3", "item-title", `#${item.id}: ${item.title}`));
        header.appendChild(buildStatusTag(item.status));
        card.appendChild(header);

        const meta = el("div", "meta-row");
        meta.appendChild(el("span", "", `Category: ${item.category}`));
        meta.appendChild(el("span", "", `Location: ${item.location}`));
        meta.appendChild(el("span", "", `Lost: ${formatDate(item.event_time)}`));
        card.appendChild(meta);
        card.appendChild(el("p", "", item.description));

        const viewBtn = el("button", "btn btn-secondary", "View Matches");
        viewBtn.type = "button";
        viewBtn.addEventListener("click", () => loadMatchesForLostId(item.id));
        card.appendChild(viewBtn);
        listContainer.appendChild(card);
      });
    } catch (err) {
      showError(err.message);
    }
  }

  async function loadMatchesForLostId(lostId) {
    clearBanners();
    const matchesContainer = document.getElementById("matches-container");
    matchesContainer.innerHTML = "";
    try {
      const matches = await apiFetch(`/api/matches/${encodeURIComponent(lostId)}`);
      if (!matches.length) {
        matchesContainer.appendChild(
          el("p", "", `No matches found yet for Lost Item #${lostId}.`)
        );
        return;
      }
      matchesContainer.appendChild(
        el("h3", "", `Matches for Lost Item #${lostId}`)
      );
      matches.forEach((m) => matchesContainer.appendChild(renderMatchCard(m)));
    } catch (err) {
      showError(err.message);
    }
  }

  async function loadVerificationQuestions(matchId) {
    clearBanners();
    state.activeMatchId = matchId;
    const panel = document.getElementById("verification-panel");
    panel.innerHTML = "";
    panel.appendChild(el("p", "", "Loading verification questions…"));

    try {
      const data = await apiFetch(`/api/matches/${encodeURIComponent(matchId)}/verify/start`, {
        method: "POST",
      });
      panel.innerHTML = "";

      const summary = el("div", "item-card");
      const header = el("div", "match-header");
      header.appendChild(el("h3", "item-title", `Match #${data.match_id} Verification`));
      header.appendChild(buildStatusTag(data.status));
      summary.appendChild(header);
      summary.appendChild(
        el("p", "", `Attempts used: ${data.attempts} of ${data.max_attempts}`)
      );

      if (data.status === "VERIFIED") {
        const handoverBtn = el("button", "btn btn-primary", "Arrange Handover");
        handoverBtn.type = "button";
        handoverBtn.addEventListener("click", () => completeHandover(data.match_id));
        summary.appendChild(handoverBtn);
        panel.appendChild(summary);
        return;
      }

      const form = document.createElement("form");
      form.className = "stack-list";
      data.questions.forEach((q) => {
        const field = el("div", "field");
        const label = document.createElement("label");
        const inputId = `verify-q-${q.id}`;
        label.setAttribute("for", inputId);
        label.textContent = `Q${q.id}: ${q.question}`;

        const input = document.createElement("input");
        input.type = "text";
        input.id = inputId;
        input.required = true;
        input.maxLength = 500;
        input.dataset.questionId = String(q.id);
        input.placeholder = "Enter your answer…";

        field.appendChild(label);
        field.appendChild(input);
        form.appendChild(field);
      });

      const submitBtn = el("button", "btn btn-primary", "Submit Verification Answers");
      submitBtn.type = "submit";
      form.appendChild(submitBtn);

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!form.reportValidity()) return;
        const answers = Array.from(form.querySelectorAll("input[data-question-id]")).map((inp) => ({
          question_id: Number(inp.dataset.questionId),
          answer: inp.value.trim(),
        }));
        setButtonLoading(submitBtn, true, "Evaluating…", "Submit Verification Answers");
        try {
          const res = await apiFetch(`/api/matches/${encodeURIComponent(matchId)}/verify/answer`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ answers }),
          });
          renderVerificationResult(panel, res);
          refreshNotificationBadge();
        } catch (err) {
          showError(err.message);
        } finally {
          setButtonLoading(submitBtn, false, "Evaluating…", "Submit Verification Answers");
        }
      });

      summary.appendChild(form);
      panel.appendChild(summary);
    } catch (err) {
      panel.innerHTML = "";
      showError(err.message);
    }
  }

  function renderVerificationResult(panel, res) {
    const box = el("div", "result-panel");
    box.appendChild(
      el(
        "h4",
        "",
        res.result === "verified"
          ? `Ownership Verified! (Confidence: ${Math.round(res.confidence * 100)}%)`
          : `Verification ${res.result.toUpperCase()} (Confidence: ${Math.round(res.confidence * 100)}%)`
      )
    );
    box.appendChild(el("p", "", `${res.message} Remaining attempts: ${res.remaining_attempts}.`));

    if (res.result === "verified") {
      showStatus("Ownership verified! You can now arrange item handover.");
      const handoverBtn = el("button", "btn btn-primary", "Complete Handover (Mark RETURNED)");
      handoverBtn.type = "button";
      handoverBtn.addEventListener("click", () => completeHandover(res.match_id));
      box.appendChild(handoverBtn);
    } else {
      showError(`Verification failed. ${res.remaining_attempts} attempt(s) remaining.`);
    }
    panel.appendChild(box);
  }

  async function completeHandover(matchId) {
    clearBanners();
    try {
      const ho = await apiFetch(`/api/matches/${encodeURIComponent(matchId)}/handover`, {
        method: "POST",
      });
      showStatus(
        `${ho.message} Owner: ${ho.owner_contact} | Finder: ${ho.finder_contact}`
      );
      refreshNotificationBadge();
      if (state.activeSection === "verification") {
        const panel = document.getElementById("verification-panel");
        const done = el("div", "result-panel");
        done.appendChild(el("h4", "", `Match #${ho.match_id} — RETURNED`));
        done.appendChild(el("p", "", `${ho.message} Contacts shared via notifications.`));
        panel.appendChild(done);
      }
    } catch (err) {
      showError(err.message);
    }
  }

  async function loadNotifications(contact) {
    clearBanners();
    const list = document.getElementById("notifications-list");
    list.innerHTML = "";
    if (!contact) {
      list.appendChild(el("p", "", "Enter a contact above to load notifications."));
      return;
    }

    try {
      const items = await apiFetch(
        `/api/notifications?contact=${encodeURIComponent(contact)}`
      );
      updateBadgeCount(items.filter((n) => !n.read).length);
      if (!items.length) {
        list.appendChild(el("p", "", `No notifications yet for ${contact}.`));
        return;
      }

      items.forEach((note) => {
        const card = el("article", `notif-card${note.read ? "" : " notif-unread"}`);
        const header = el("div", "item-header");
        header.appendChild(el("strong", "", note.read ? "Read" : "Unread"));
        header.appendChild(el("span", "field-hint", formatDate(note.created_at)));
        card.appendChild(header);
        card.appendChild(el("p", "", note.message));

        if (!note.read) {
          const readBtn = el("button", "btn btn-secondary", "Mark as Read");
          readBtn.type = "button";
          readBtn.addEventListener("click", async () => {
            await apiFetch(`/api/notifications/${note.id}/read`, { method: "PATCH" });
            loadNotifications(contact);
          });
          card.appendChild(readBtn);
        }
        list.appendChild(card);
      });
    } catch (err) {
      showError(err.message);
    }
  }

  function updateBadgeCount(unread) {
    if (unread > 0) {
      notifBadge.textContent = String(unread);
      notifBadge.hidden = false;
    } else {
      notifBadge.hidden = true;
    }
  }

  async function refreshNotificationBadge() {
    if (!state.activeContact) return;
    try {
      const items = await apiFetch(
        `/api/notifications?contact=${encodeURIComponent(state.activeContact)}`
      );
      updateBadgeCount(items.filter((n) => !n.read).length);
    } catch (_) {
      // Non-blocking badge refresh
    }
  }

  async function checkHealth() {
    try {
      const h = await apiFetch("/health");
      aiModeBadge.textContent =
        h.ai_mode === "gemini" ? `AI: ${h.gemini_model}` : "AI: Offline Fallback Mode";
    } catch (_) {
      aiModeBadge.textContent = "Status unavailable";
    }
  }

  // Wire navigation & forms
  navButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.section;
      switchSection(target);
      if (target === "notifications" && state.activeContact) {
        loadNotifications(state.activeContact);
      } else if (target === "my-matches" && state.activeContact) {
        loadLostItems(state.activeContact);
      }
    });
  });

  activeContactInput.addEventListener("change", (e) => setActiveContact(e.target.value));

  document.getElementById("lost-time").value = defaultLocalDatetime();
  document.getElementById("found-time").value = defaultLocalDatetime();

  document.getElementById("form-lost").addEventListener("submit", (e) => {
    e.preventDefault();
    submitReportForm(
      e.currentTarget,
      "/api/lost",
      document.getElementById("btn-submit-lost"),
      "Submit Lost Report & Find Matches",
      document.getElementById("lost-result"),
      "Lost"
    );
  });

  document.getElementById("form-found").addEventListener("submit", (e) => {
    e.preventDefault();
    submitReportForm(
      e.currentTarget,
      "/api/found",
      document.getElementById("btn-submit-found"),
      "Submit Found Report",
      document.getElementById("found-result"),
      "Found"
    );
  });

  document.getElementById("form-lookup-matches").addEventListener("submit", (e) => {
    e.preventDefault();
    const lostId = document.getElementById("matches-lost-id").value.trim();
    const contact = document.getElementById("matches-contact").value.trim();
    if (contact) setActiveContact(contact);
    if (lostId) {
      loadMatchesForLostId(lostId);
    } else {
      loadLostItems(contact);
    }
  });

  document.getElementById("btn-load-all-lost").addEventListener("click", () => {
    loadLostItems("");
  });

  document.getElementById("form-start-verify").addEventListener("submit", (e) => {
    e.preventDefault();
    const matchId = document.getElementById("verify-match-id").value.trim();
    if (matchId) loadVerificationQuestions(matchId);
  });

  document.getElementById("form-notifications").addEventListener("submit", (e) => {
    e.preventDefault();
    const contact = document.getElementById("notif-contact").value.trim();
    setActiveContact(contact);
    loadNotifications(contact);
  });

  checkHealth();
})();
