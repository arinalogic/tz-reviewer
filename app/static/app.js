const messageBar = document.getElementById("message-bar");
const tabButtons = document.querySelectorAll(".tab-button");
const tabPanels = document.querySelectorAll(".tab-panel");

let selectedReviewId = null;
let auditRuns = [];
let currentReviewLists = {
  questions: [],
  criteria: [],
};

const reasonLabels = {
  TOO_VAGUE_INPUT: "слишком сырой текст",
  CONTRADICTORY_INPUT: "противоречия в тексте",
  LOW_CONFIDENCE: "ИИ не уверен",
  INVALID_JSON: "неверный формат ответа ИИ",
  AI_REQUEST_FAILED: "сервис ИИ недоступен",
  DOCUMENT_NOT_FOUND: "документ не найден",
  REVIEW_NOT_FOUND: "рецензия не найдена",
  INVALID_FORMAT: "неверный формат выгрузки",
  EMPTY_TITLE: "укажите название документа",
  EMPTY_TEXT: "укажите текст документа",
  TITLE_TOO_LONG: "название длиннее 200 символов",
  TEXT_TOO_LONG: "текст длиннее 20000 символов",
};

function showMessage(message, type, actionLabel, action) {
  messageBar.replaceChildren();
  messageBar.className = "message-bar " + (type || "");
  const text = document.createElement("span");
  text.textContent = message;
  messageBar.appendChild(text);

  if (actionLabel && action) {
    const button = document.createElement("button");
    button.className = "button secondary";
    button.type = "button";
    button.textContent = actionLabel;
    button.addEventListener("click", action);
    messageBar.appendChild(button);
  }
  messageBar.hidden = false;
}

function clearMessage() {
  messageBar.replaceChildren();
  messageBar.hidden = true;
}

function translateReason(code) {
  if (!code) {
    return "причина не указана";
  }
  if (Object.prototype.hasOwnProperty.call(reasonLabels, code)) {
    return reasonLabels[code] + " [" + code + "]";
  }
  return code;
}

function translateErrorDetail(detail) {
  if (detail === "Document not found") {
    return translateReason("DOCUMENT_NOT_FOUND");
  }
  if (detail === "Review not found") {
    return translateReason("REVIEW_NOT_FOUND");
  }
  return translateReason(detail);
}

async function apiRequest(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    showMessage("Сервер не отвечает", "error");
    throw new Error("Сервер не отвечает");
  }

  let data = null;
  try {
    data = await response.json();
  } catch (error) {
    if (response.ok) {
      showMessage("Сервер вернул некорректный ответ", "error");
      throw new Error("Сервер вернул некорректный ответ");
    }
  }

  if (!response.ok) {
    const detail = data && data.detail ? data.detail : "HTTP " + response.status;
    const message = response.status === 502
      ? "Сервис ИИ недоступен, попробуйте позже"
      : translateErrorDetail(detail);
    showMessage(message, "error");
    throw new Error(message);
  }
  return data;
}

function formatDate(value) {
  if (!value) {
    return "—";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }
  return new Intl.DateTimeFormat("ru-RU", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function displayValue(value) {
  if (value === null || value === undefined) {
    return "—";
  }
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

function makeCell(value) {
  const cell = document.createElement("td");
  cell.textContent = displayValue(value);
  return cell;
}

function makeOpenButton(reviewId) {
  const button = document.createElement("button");
  button.className = "button secondary";
  button.type = "button";
  button.textContent = "Открыть";
  button.addEventListener("click", function () {
    openReview(reviewId);
  });
  return button;
}

function setActiveTab(tabName) {
  tabButtons.forEach(function (button) {
    const active = button.dataset.tab === tabName;
    button.classList.toggle("active", active);
    button.setAttribute("aria-current", active ? "page" : "false");
  });
  tabPanels.forEach(function (panel) {
    const active = panel.id === "tab-" + tabName;
    panel.hidden = !active;
    panel.classList.toggle("active", active);
  });

  if (tabName === "documents") {
    loadDocuments();
  } else if (tabName === "reviews") {
    loadReviews();
  } else if (tabName === "review-detail") {
    loadReviewDetail();
  } else if (tabName === "audit") {
    loadAudit();
  }
}

async function loadDocuments() {
  const body = document.getElementById("documents-body");
  const empty = document.getElementById("documents-empty");
  body.replaceChildren();
  empty.hidden = true;
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.colSpan = 5;
  cell.textContent = "Загрузка…";
  row.appendChild(cell);
  body.appendChild(row);
  showMessage("Загрузка…", "info");

  try {
    const documents = await apiRequest("/documents");
    body.replaceChildren();
    if (documents.length === 0) {
      empty.hidden = false;
    } else {
      documents.forEach(function (documentItem) {
        const documentRow = document.createElement("tr");
        documentRow.appendChild(makeCell(documentItem.id));
        documentRow.appendChild(makeCell(documentItem.title));
        documentRow.appendChild(makeCell(formatDate(documentItem.created_at)));
        documentRow.appendChild(makeCell(documentItem.text_length));

        const actionCell = document.createElement("td");
        const button = document.createElement("button");
        button.className = "button primary";
        button.type = "button";
        button.textContent = "Создать рецензию";
        button.addEventListener("click", function () {
          createReview(documentItem.id, button);
        });
        actionCell.appendChild(button);
        documentRow.appendChild(actionCell);
        body.appendChild(documentRow);
      });
    }
    clearMessage();
  } catch (error) {
    body.replaceChildren();
    showMessage(error.message || "Не удалось загрузить документы", "error");
  }
}

async function createReview(documentId, button) {
  button.disabled = true;
  showMessage("Идёт рецензия, это может занять до минуты", "info");
  try {
    const result = await apiRequest("/documents/" + encodeURIComponent(documentId) + "/review", {
      method: "POST",
    });
    if (result.needs_review) {
      const counter = document.getElementById("review-counter");
      const count = Number(counter.textContent) + 1;
      counter.textContent = String(count);
      counter.hidden = false;
    }
    showMessage("Рецензия создана", "success", "Открыть рецензию", function () {
      openReview(result.review_id);
    });
  } catch (error) {
    showMessage(error.message || "Не удалось создать рецензию", "error");
  } finally {
    button.disabled = false;
  }
}

async function loadReviews(options) {
  const showLoading = !options || options.showLoading !== false;
  const needsList = document.getElementById("needs-review-list");
  const needsEmpty = document.getElementById("needs-review-empty");
  const needsHeading = document.getElementById("needs-review-heading");
  const reviewsBody = document.getElementById("reviews-body");
  const reviewsEmpty = document.getElementById("reviews-empty");
  needsList.replaceChildren();
  reviewsBody.replaceChildren();
  needsHeading.textContent = "Требует проверки (0)";
  needsEmpty.hidden = true;
  reviewsEmpty.hidden = true;
  const loadingRow = document.createElement("tr");
  const loadingCell = document.createElement("td");
  loadingCell.colSpan = 6;
  loadingCell.textContent = "Загрузка…";
  loadingRow.appendChild(loadingCell);
  reviewsBody.appendChild(loadingRow);
  if (showLoading) {
    showMessage("Загрузка…", "info");
  }

  try {
    const reviews = await apiRequest("/reviews");
    const flagged = reviews.filter(function (review) {
      return review.needs_review;
    });
    document.getElementById("review-counter").textContent = String(flagged.length);
    document.getElementById("review-counter").hidden = flagged.length === 0;
    needsHeading.textContent = "Требует проверки (" + flagged.length + ")";
    needsEmpty.hidden = flagged.length > 0;
    reviewsBody.replaceChildren();
    reviewsEmpty.hidden = reviews.length > 0;

    flagged.forEach(function (review) {
      const item = document.createElement("div");
      item.className = "needs-review-item";
      const details = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = "Рецензия №" + displayValue(review.id) +
        " · документ №" + displayValue(review.document_id) +
        ": " + displayValue(review.document_title);
      const date = document.createElement("p");
      date.textContent = formatDate(review.created_at);
      const reason = document.createElement("p");
      reason.textContent = translateReason(review.error);
      details.append(title, date, reason);
      item.append(details, makeOpenButton(review.id));
      needsList.appendChild(item);
    });

    reviews.forEach(function (review) {
      const row = document.createElement("tr");
      row.appendChild(makeCell(review.id));
      row.appendChild(makeCell(review.document_id));
      row.appendChild(makeCell(review.document_title));
      row.appendChild(makeCell(formatDate(review.created_at)));

      const statusCell = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = "status-badge " + (review.needs_review ? "needs-review" : "ok");
      badge.textContent = review.needs_review ? "требует проверки" : "ок";
      statusCell.appendChild(badge);
      if (review.needs_review) {
        const reason = document.createElement("div");
        reason.className = "muted";
        reason.textContent = translateReason(review.error);
        statusCell.appendChild(reason);
      }
      row.appendChild(statusCell);

      const actionCell = document.createElement("td");
      actionCell.appendChild(makeOpenButton(review.id));
      row.appendChild(actionCell);
      reviewsBody.appendChild(row);
    });
    if (showLoading) {
      clearMessage();
    }
  } catch (error) {
    reviewsBody.replaceChildren();
    showMessage(error.message || "Не удалось загрузить рецензии", "error");
  }
}

function openReview(reviewId) {
  selectedReviewId = reviewId;
  setActiveTab("review-detail");
}

function appendList(container, values) {
  container.replaceChildren();
  if (!Array.isArray(values) || values.length === 0) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "Нет данных";
    container.appendChild(empty);
    return;
  }
  const list = document.createElement("ul");
  values.forEach(function (value) {
    const item = document.createElement("li");
    item.textContent = displayValue(value);
    list.appendChild(item);
  });
  container.appendChild(list);
}

function appendRisks(container, risks) {
  container.replaceChildren();
  if (!Array.isArray(risks) || risks.length === 0) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "Нет данных";
    container.appendChild(empty);
    return;
  }
  risks.forEach(function (risk) {
    const item = document.createElement("div");
    item.className = "risk-item";
    const severity = document.createElement("span");
    const severityValue = String(risk.severity || "").toLowerCase();
    const severityClass = ["high", "medium", "low"].includes(severityValue)
      ? severityValue
      : "low";
    severity.className = "severity-badge " + severityClass;
    severity.textContent = displayValue(risk.severity);
    const description = document.createElement("p");
    description.textContent = displayValue(risk.description);
    item.append(severity, description);
    container.appendChild(item);
  });
}

async function loadReviewDetail() {
  const hint = document.getElementById("review-hint");
  const content = document.getElementById("review-content");
  if (selectedReviewId === null) {
    hint.hidden = false;
    content.hidden = true;
    clearMessage();
    return;
  }

  hint.hidden = true;
  content.hidden = true;
  showMessage("Загрузка…", "info");
  try {
    const review = await apiRequest("/reviews/" + encodeURIComponent(selectedReviewId));
    const raw = review.review_json;
    document.getElementById("review-title").textContent =
      "Рецензия №" + displayValue(review.id) +
      " · документ №" + displayValue(review.document_id) +
      ": " + displayValue(review.document_title);
    document.getElementById("review-date").textContent = formatDate(review.created_at);
    const warning = document.getElementById("review-warning");
    const objectReview = raw && typeof raw === "object" && !Array.isArray(raw);
    document.getElementById("review-confidence").textContent =
      objectReview ? displayValue(raw.confidence) : "—";
    warning.hidden = !review.needs_review;
    warning.textContent = "Требует проверки: " +
      translateReason((objectReview && raw.review_reason) || review.error);

    document.getElementById("download-json").href =
      "/reviews/" + encodeURIComponent(review.id) + "/export?format=json";
    document.getElementById("download-csv").href =
      "/reviews/" + encodeURIComponent(review.id) + "/export?format=csv";

    if (typeof raw === "string") {
      document.getElementById("review-summary").replaceChildren();
      const rawSummary = document.createElement("pre");
      rawSummary.textContent = raw;
      document.getElementById("review-summary").appendChild(rawSummary);
      document.getElementById("review-risks").replaceChildren();
      document.getElementById("review-missing").replaceChildren();
      document.getElementById("review-questions").replaceChildren();
      document.getElementById("review-criteria").replaceChildren();
      currentReviewLists = { questions: [], criteria: [] };
    } else {
      document.getElementById("review-summary").textContent =
        objectReview ? displayValue(raw.summary) : "Нет данных";
      appendRisks(document.getElementById("review-risks"), objectReview ? raw.risks : []);
      appendList(
        document.getElementById("review-missing"),
        objectReview ? raw.missing_requirements : [],
      );
      currentReviewLists.questions = objectReview && Array.isArray(raw.questions_to_client)
        ? raw.questions_to_client
        : [];
      currentReviewLists.criteria = objectReview && Array.isArray(raw.acceptance_criteria)
        ? raw.acceptance_criteria
        : [];
      appendList(document.getElementById("review-questions"), currentReviewLists.questions);
      appendList(document.getElementById("review-criteria"), currentReviewLists.criteria);
    }

    document.getElementById("source-text").textContent = displayValue(review.document_text);
    document.getElementById("raw-review").textContent = typeof raw === "string"
      ? raw
      : JSON.stringify(raw, null, 2);
    content.hidden = false;
    clearMessage();
  } catch (error) {
    content.hidden = true;
    showMessage(error.message || "Не удалось загрузить рецензию", "error");
  }
}

async function copyList(values) {
  const text = values.map(function (value) {
    return displayValue(value);
  }).join("\n");
  try {
    await navigator.clipboard.writeText(text);
    showMessage("Скопировано в буфер обмена", "success");
  } catch (error) {
    showMessage("Не удалось скопировать текст", "error");
  }
}

function auditStatusLabel(status) {
  const labels = {
    ok: "ок",
    needs_review: "требует проверки",
    error: "ошибка",
  };
  return labels[status] || displayValue(status);
}

function auditNumber(value) {
  if (value === null || value === undefined || String(value).trim() === "") {
    return null;
  }
  return String(value);
}

function auditDocumentOrReview(run) {
  const input = typeof run.input === "string" ? run.input : "";
  const documentMatch = input.match(/\bdocument_id=(\d+)\b/);
  const reviewMatch = input.match(/\breview_id=(\d+)\b/);
  let documentId = documentMatch ? documentMatch[1] : null;
  let reviewId = reviewMatch ? reviewMatch[1] : null;
  let output = run.output;

  if (typeof output === "string" && output.trim()) {
    try {
      output = JSON.parse(output);
    } catch (error) {
      output = null;
    }
  }

  if (output && typeof output === "object" && !Array.isArray(output)) {
    documentId = auditNumber(output.document_id) || documentId;
    reviewId = auditNumber(output.review_id) || reviewId;
  }

  const entities = [];
  if (documentId !== null) {
    entities.push("документ №" + documentId);
  }
  if (reviewId !== null) {
    entities.push("рецензия №" + reviewId);
  }
  return entities.length > 0 ? entities.join(" · ") : "—";
}

function renderAudit() {
  const body = document.getElementById("audit-body");
  const empty = document.getElementById("audit-empty");
  const filter = document.getElementById("audit-filter").value;
  const filtered = filter === "all"
    ? auditRuns
    : auditRuns.filter(function (run) {
      return run.status === filter;
    });
  body.replaceChildren();
  empty.hidden = filtered.length > 0;

  filtered.forEach(function (run) {
    const row = document.createElement("tr");
    row.appendChild(makeCell(run.id));
    row.appendChild(makeCell(formatDate(run.created_at)));
    row.appendChild(makeCell(run.action));
    row.appendChild(makeCell(auditStatusLabel(run.status)));
    row.appendChild(makeCell(auditDocumentOrReview(run)));
    row.appendChild(makeCell(run.error ? translateReason(run.error) : run.error));
    row.appendChild(makeCell(run.duration_ms));

    const detailsCell = document.createElement("td");
    const details = document.createElement("details");
    details.className = "audit-details";
    const summary = document.createElement("summary");
    summary.textContent = "Показать";
    const inputHeading = document.createElement("strong");
    inputHeading.textContent = "Входные данные";
    const input = document.createElement("pre");
    input.textContent = displayValue(run.input);
    const outputHeading = document.createElement("strong");
    outputHeading.textContent = "Результат";
    const output = document.createElement("pre");
    output.textContent = displayValue(run.output);
    details.append(summary, inputHeading, input, outputHeading, output);
    detailsCell.appendChild(details);
    row.appendChild(detailsCell);
    body.appendChild(row);
  });
}

async function loadAudit() {
  const body = document.getElementById("audit-body");
  body.replaceChildren();
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.colSpan = 8;
  cell.textContent = "Загрузка…";
  row.appendChild(cell);
  body.appendChild(row);
  showMessage("Загрузка…", "info");
  try {
    auditRuns = await apiRequest("/audit_runs?limit=100");
    renderAudit();
    clearMessage();
  } catch (error) {
    body.replaceChildren();
    showMessage(error.message || "Не удалось загрузить аудит", "error");
  }
}

document.querySelectorAll(".tab-button").forEach(function (button) {
  button.addEventListener("click", function () {
    setActiveTab(button.dataset.tab);
  });
});

document.getElementById("refresh-documents").addEventListener("click", loadDocuments);
document.getElementById("audit-filter").addEventListener("change", renderAudit);

document.getElementById("document-text").addEventListener("input", function (event) {
  document.getElementById("text-counter").textContent =
    event.target.value.length + " / 20000";
});

document.getElementById("document-form").addEventListener("submit", async function (event) {
  event.preventDefault();
  const title = document.getElementById("document-title").value;
  const text = document.getElementById("document-text").value;
  try {
    await apiRequest("/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: title, text: text }),
    });
    event.target.reset();
    document.getElementById("text-counter").textContent = "0 / 20000";
    await loadDocuments();
    showMessage("Документ добавлен", "success");
  } catch (error) {
    showMessage(error.message || "Не удалось добавить документ", "error");
  }
});

document.getElementById("copy-questions").addEventListener("click", function () {
  copyList(currentReviewLists.questions);
});

document.getElementById("copy-criteria").addEventListener("click", function () {
  copyList(currentReviewLists.criteria);
});

async function initializePanel() {
  await loadDocuments();
  await loadReviews({ showLoading: false });
}

initializePanel();
