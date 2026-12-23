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
  try {
    window.scrollBy(0, 600);
  } catch {}
  const cards = document.querySelectorAll(
    "[data-job-id], [data-occludable-job-id], .job-card-container, .scaffold-layout__list-item, ul.jobs-search__results-list li"
  );
  const seen = new Set();
  const jobs = [];
  for (const card of cards) {
    const rawId =
      card.getAttribute("data-job-id") ||
      card.getAttribute("data-occludable-job-id") ||
      card.querySelector("[data-job-id]")?.getAttribute("data-job-id") ||
      "";
    const linkEl = card.querySelector("a[href*='/jobs/view/']");
    const href = linkEl?.getAttribute("href") || "";
    const idMatch = href.match(/\/jobs\/view\/(?:[^/?#]*-)?(\d+)/);
    const linkedinJobId = (rawId || idMatch?.[1] || "").replace(/\D+/g, "");
    if (!linkedinJobId || seen.has(linkedinJobId)) continue;
    seen.add(linkedinJobId);

    const title = (
      card.querySelector(
        ".job-card-list__title--link strong, .job-card-list__title, .artdeco-entity-lockup__title, .base-search-card__title, a[href*='/jobs/view/']"
      )?.textContent || ""
    )
      .replace(/\s+/g, " ")
      .trim();
    const company = (
      card.querySelector(
        ".job-card-container__company-name, .job-card-container__primary-description, .artdeco-entity-lockup__subtitle span, .artdeco-entity-lockup__subtitle, .base-search-card__subtitle"
      )?.textContent || "Company on LinkedIn"
    )
      .replace(/\s+/g, " ")
      .trim();
    const location = (
      card.querySelector(
        ".job-card-container__metadata-wrapper li, .job-card-container__metadata-item, .artdeco-entity-lockup__caption, .job-search-card__location"
      )?.textContent || ""
    )
      .replace(/\s+/g, " ")
      .trim();
    const cardText = (card.textContent || "").toLowerCase();
    const applyType = cardText.includes("easy apply") ? "EASY_APPLY" : "EXTERNAL";

    if (title) {
      jobs.push({
        linkedinJobId,
        title: title.slice(0, 140),
        company: company.slice(0, 100),
        location: location.slice(0, 100),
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

function extractUnstopOpportunities() {
  if (hasSecurityChallenge()) {
    return { captchaDetected: true, jobs: [] };
  }
  const links = document.querySelectorAll("a[href*='/internships/'], a[href*='/jobs/']");
  const seen = new Set();
  const jobs = [];
  for (const link of links) {
    const href = link.getAttribute("href") || "";
    const match = href.match(/\/(?:internships|jobs)\/[^/?#]+-(\d+)/);
    const id = match?.[1];
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const card = link.closest("app-opportunity-card, .single_profile, .opp_card, div") || link;
    const title = (
      card.querySelector("h2, h3, .opp_title, .title")?.textContent ||
      link.textContent ||
      ""
    ).trim();
    const company = (
      card.querySelector("p, .org_name, .company_name, span")?.textContent ||
      "Unstop Organization"
    ).trim();
    const fullUrl = href.startsWith("http") ? href : `https://unstop.com${href}`;
    if (title && title.length > 2) {
      jobs.push({
        linkedinJobId: `unstop_${id}`,
        platform: "UNSTOP",
        title: title.slice(0, 120),
        company: company.slice(0, 100),
        location: "India",
        applyType: "EASY_APPLY",
        jobUrl: fullUrl,
      });
    }
  }
  return { captchaDetected: false, jobs: jobs.slice(0, 25) };
}

function openEasyApplyModal() {
  if (hasSecurityChallenge()) return { captchaDetected: true, opened: false };
  const isUnstop = window.location.hostname.includes("unstop.com");
  const btn = isUnstop
    ? Array.from(document.querySelectorAll("button, a")).find((b) =>
        /register|apply now|quick apply/i.test(b.textContent || "")
      )
    : document.querySelector(".jobs-apply-button--top-card button") ||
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
    const isUnstop =
      msg.platform === "UNSTOP" || window.location.hostname.includes("unstop.com");
    sendResponse(isUnstop ? extractUnstopOpportunities() : extractJobsFromSearchPage());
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
