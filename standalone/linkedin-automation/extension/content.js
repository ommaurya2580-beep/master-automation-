function hasSecurityChallenge() {
  const url = window.location.href.toLowerCase();
  if (url.includes("/checkpoint/") || url.includes("/challenge/")) return true;
  const text = (document.body?.innerText || "").toLowerCase();
  return (
    text.includes("let's do a quick security check") ||
    text.includes("verify you are human")
  );
}

function extractJobsFromSearchPage() {
  if (hasSecurityChallenge()) {
    return { captchaDetected: true, jobs: [] };
  }
  const cards = document.querySelectorAll("[data-job-id], .job-card-container");
  const jobs = [];
  for (const card of cards) {
    const rawId =
      card.getAttribute("data-job-id") ||
      card.getAttribute("data-occludable-job-id") ||
      "";
    const linkEl = card.querySelector("a[href*='/jobs/view/']");
    const href = linkEl?.getAttribute("href") || "";
    const idMatch = href.match(/\/jobs\/view\/(\d+)/);
    const linkedinJobId = (rawId || idMatch?.[1] || "").replace(/\D+/g, "");
    if (!linkedinJobId) continue;

    const title = (
      card.querySelector(".job-card-list__title, strong, a[href*='/jobs/view/']")
        ?.textContent || ""
    ).trim();
    const company = (
      card.querySelector(".job-card-container__primary-description, .artdeco-entity-lockup__subtitle")
        ?.textContent || ""
    ).trim();
    const location = (
      card.querySelector(".job-card-container__metadata-item, .artdeco-entity-lockup__caption")
        ?.textContent || ""
    ).trim();
    const cardText = (card.textContent || "").toLowerCase();
    const applyType = cardText.includes("easy apply") ? "EASY_APPLY" : "EXTERNAL";

    if (title && company) {
      jobs.push({
        linkedinJobId,
        title,
        company,
        location,
        applyType,
        jobUrl: `https://www.linkedin.com/jobs/view/${linkedinJobId}/`,
      });
    }
  }
  return { captchaDetected: false, jobs: jobs.slice(0, 25) };
}

function readEasyApplyFields() {
  const modal = document.querySelector(".jobs-easy-apply-modal, [role='dialog']");
  if (!modal) return [];
  const fields = [];
  const inputs = modal.querySelectorAll("input, select, textarea");
  for (const el of inputs) {
    if (el.type === "hidden" || el.type === "file") continue;
    const id = el.id || el.name || `field_${fields.length}`;
    const labelEl =
      (el.id && modal.querySelector(`label[for="${CSS.escape(el.id)}"]`)) ||
      el.closest("div")?.querySelector("label, legend, span");
    const label = (labelEl?.textContent || el.getAttribute("aria-label") || el.placeholder || "").trim();
    if (!label) continue;
    let type = "text";
    if (el.tagName === "SELECT") type = "select";
    else if (el.type === "radio") type = "radio";
    else if (el.type === "checkbox") type = "checkbox";
    else if (el.type === "number") type = "number";
    fields.push({ key: id, label, type, required: el.required });
  }
  return fields;
}

function fillEasyApplyFields(filledMap) {
  const modal = document.querySelector(".jobs-easy-apply-modal, [role='dialog']");
  if (!modal) return 0;
  let filledCount = 0;
  for (const [key, val] of Object.entries(filledMap || {})) {
    const el =
      modal.querySelector(`#${CSS.escape(key)}`) ||
      modal.querySelector(`[name="${CSS.escape(key)}"]`);
    if (!el) continue;
    el.value = val;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    filledCount++;
  }
  return filledCount;
}

function openEasyApplyModal() {
  if (hasSecurityChallenge()) return { captchaDetected: true, opened: false };
  const btn =
    document.querySelector(".jobs-apply-button--top-card button") ||
    Array.from(document.querySelectorAll("button")).find((b) =>
      /easy apply/i.test(b.textContent || "")
    );
  if (!btn) return { captchaDetected: false, opened: false };
  btn.click();
  return { captchaDetected: false, opened: true };
}

function clickSubmitOrNext() {
  const modal = document.querySelector(".jobs-easy-apply-modal, [role='dialog']");
  if (!modal) return { submitted: false };
  const submitBtn = Array.from(modal.querySelectorAll("button")).find((b) =>
    /submit application/i.test(b.textContent || "")
  );
  if (submitBtn && !submitBtn.disabled) {
    submitBtn.click();
    return { submitted: true };
  }
  return { submitted: false };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "EXTRACT_JOBS") {
    sendResponse(extractJobsFromSearchPage());
    return true;
  }
  if (msg?.type === "OPEN_EASY_APPLY") {
    sendResponse(openEasyApplyModal());
    return true;
  }
  if (msg?.type === "READ_MODAL_FIELDS") {
    sendResponse({
      captchaDetected: hasSecurityChallenge(),
      fields: readEasyApplyFields(),
    });
    return true;
  }
  if (msg?.type === "FILL_MODAL_FIELDS") {
    sendResponse({ filledCount: fillEasyApplyFields(msg.filled || {}) });
    return true;
  }
  if (msg?.type === "CLICK_SUBMIT_OR_NEXT") {
    sendResponse(clickSubmitOrNext());
    return true;
  }
  return false;
});
