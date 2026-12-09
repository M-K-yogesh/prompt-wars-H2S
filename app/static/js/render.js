/* render.js — pure DOM builders using textContent only (XSS-safe) */

const STEPS = ["REPORTED", "MATCHED", "VERIFYING", "VERIFIED", "RETURNED"];

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function formatDate(isoStr) {
  if (!isoStr) return "Unknown time";
  const d = new Date(isoStr);
  return Number.isNaN(d.getTime()) ? String(isoStr) : d.toLocaleString();
}

export function buildStatusTag(status) {
  const upper = String(status || "REPORTED").toUpperCase();
  let extra = "";
  if (upper === "VERIFIED" || upper === "RETURNED") extra = " tag-success";
  else if (upper === "VERIFYING") extra = " tag-amber";
  return el("span", `tag${extra}`, upper);
}

export function buildStepper(currentStatus) {
  const list = el("ol", "stepper");
  list.setAttribute("aria-label", "Item recovery progress");
  const idx = Math.max(0, STEPS.indexOf(String(currentStatus || "REPORTED").toUpperCase()));

  STEPS.forEach((step, i) => {
    let cls = "step-pill";
    if (i < idx) cls += " is-done";
    else if (i === idx) cls += " is-current";
    const li = el("li", cls, step);
    if (i === idx) li.setAttribute("aria-current", "step");
    list.appendChild(li);
  });
  return list;
}

export function renderDashboardReports(container, reports, onViewMatches) {
  container.replaceChildren();
  if (!reports || reports.length === 0) {
    container.appendChild(
      el("p", "empty-state", "No reports yet. Use Report Lost or Report Found above to get started.")
    );
    return;
  }

  reports.forEach((item) => {
    const card = el("article", "item-card");
    const header = el("div", "item-header");
    header.appendChild(el("h3", "item-title", `#${item.id} ${item.title} (${item.type.toUpperCase()})`));
    header.appendChild(buildStatusTag(item.status));
    card.appendChild(header);

    const meta = el("div", "meta-row");
    meta.appendChild(el("span", "", `Category: ${item.category}`));
    meta.appendChild(el("span", "", `Location: ${item.location}`));
    meta.appendChild(el("span", "", `Time: ${formatDate(item.event_time)}`));
    card.appendChild(meta);

    card.appendChild(buildStepper(item.status));

    if (item.type === "lost") {
      const actions = el("div", "form-actions");
      const btn = el("button", "btn btn-secondary btn-sm", "View Matches");
      btn.type = "button";
      btn.addEventListener("click", () => onViewMatches(item.id));
      actions.appendChild(btn);
      card.appendChild(actions);
    }
    container.appendChild(card);
  });
}

export function renderNotificationsList(container, notifications, onMarkRead, limit = null) {
  container.replaceChildren();
  const list = limit ? (notifications || []).slice(0, limit) : notifications || [];
  if (list.length === 0) {
    container.appendChild(el("p", "empty-state", "No alerts yet."));
    return;
  }

  list.forEach((note) => {
    const card = el("article", `notif-card${note.read ? "" : " notif-unread"}`);
    const header = el("div", "item-header");
    header.appendChild(el("strong", "", note.read ? "Read" : "Unread Alert"));
    header.appendChild(el("span", "field-hint", formatDate(note.created_at)));
    card.appendChild(header);
    card.appendChild(el("p", "", note.message));

    if (!note.read && onMarkRead) {
      const btn = el("button", "btn btn-secondary btn-sm", "Mark as read");
      btn.type = "button";
      btn.addEventListener("click", () => onMarkRead(note.id));
      card.appendChild(btn);
    }
    container.appendChild(card);
  });
}

export function renderMatchCard(match, { onVerify, onHandover }) {
  const card = el("article", "match-card");
  const header = el("div", "match-header");
  header.appendChild(el("h2", "item-title", `Match #${match.id} — Score: ${Math.round(match.score)} / 100`));
  header.appendChild(buildStatusTag(match.status));
  card.appendChild(header);

  const found = match.found_item;
  if (found) {
    card.appendChild(el("p", "", `Found #${found.id}: ${found.title} — ${found.description}`));
    const meta = el("div", "meta-row");
    meta.appendChild(el("span", "", `Location: ${found.location}`));
    meta.appendChild(el("span", "", `Found: ${formatDate(found.event_time)}`));
    card.appendChild(meta);

    if (found.image_url) {
      const img = document.createElement("img");
      img.src = found.image_url;
      img.alt = `Photo of found item: ${found.title}`;
      img.className = "item-thumb";
      img.loading = "lazy";
      img.width = 220;
      img.height = 165;
      card.appendChild(img);
    }
  }

  if (match.breakdown) {
    const grid = el("div", "breakdown-grid");
    Object.entries(match.breakdown).forEach(([factor, info]) => {
      const maxPts = Number(info.weight) || 1;
      const pts = Number(info.weighted_points) || 0;
      const pct = Math.max(0, Math.min(100, Math.round((pts / maxPts) * 100)));

      const row = el("div", "factor-row");
      const label = el("div", "factor-label");
      label.appendChild(el("span", "", `${factor} (${maxPts}%)`));
      label.appendChild(el("span", "", `${pts} / ${maxPts} pts — ${info.reason}`));
      row.appendChild(label);

      const track = el("div", "progress-track");
      track.setAttribute("role", "progressbar");
      track.setAttribute("aria-label", `${factor} match score`);
      track.setAttribute("aria-valuemin", "0");
      track.setAttribute("aria-valuemax", String(maxPts));
      track.setAttribute("aria-valuenow", String(pts));

      const fill = el("div", "progress-fill");
      fill.style.width = `${pct}%`;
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
    verifyBtn.addEventListener("click", () => onVerify(match.id));
    actions.appendChild(verifyBtn);
  }
  if (match.status === "VERIFIED") {
    const handoverBtn = el("button", "btn btn-amber", "Confirm Pickup");
    handoverBtn.type = "button";
    handoverBtn.addEventListener("click", () => onHandover(match.id));
    actions.appendChild(handoverBtn);
  }
  card.appendChild(actions);
  return card;
}

export function renderVerificationPanel(container, data, { onSubmitAnswers, onConfirmPickup }) {
  container.replaceChildren();
  const card = el("div", "item-card");
  const header = el("div", "match-header");
  header.appendChild(el("h2", "item-title", `Match #${data.match_id} Ownership Check`));
  header.appendChild(buildStatusTag(data.status));
  card.appendChild(header);
  card.appendChild(el("p", "", `Attempts used: ${data.attempts} / ${data.max_attempts}`));

  if (data.status === "VERIFIED") {
    const btn = el("button", "btn btn-amber", "Confirm Pickup");
    btn.type = "button";
    btn.addEventListener("click", () => onConfirmPickup(data.match_id));
    card.appendChild(btn);
    container.appendChild(card);
    return;
  }

  if (data.attempts >= data.max_attempts) {
    card.appendChild(
      el(
        "p",
        "banner banner-error",
        "Maximum verification attempts (3 / 3) reached. This claim is locked—please contact campus Lost & Found staff with photo ID."
      )
    );
    container.appendChild(card);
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
    input.setAttribute("aria-required", "true");
    input.maxLength = 500;
    input.dataset.questionId = String(q.id);
    input.placeholder = "Enter your answer…";

    field.appendChild(label);
    field.appendChild(input);
    form.appendChild(field);
  });

  const submitBtn = el("button", "btn btn-primary", "Submit Answers");
  submitBtn.type = "submit";
  form.appendChild(submitBtn);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    const answers = Array.from(form.querySelectorAll("input[data-question-id]")).map((inp) => ({
      question_id: Number(inp.dataset.questionId),
      answer: inp.value.trim(),
    }));
    await onSubmitAnswers(data.match_id, answers, form, submitBtn);
  });

  card.appendChild(form);
  container.appendChild(card);
}
