function hasSecurityChallenge() {
  const url = window.location.href.toLowerCase();
  if (url.includes("/checkpoint/") || url.includes("/challenge/")) return true;
  const text = (document.body?.innerText || "").toLowerCase();
  return (
    text.includes("let's do a quick security check") ||
    text.includes("verify you are human") ||
    text.includes("unusual traffic")
  );
}

function isLoginRequired() {
  const url = window.location.href.toLowerCase();
  if (url.includes("/login") || url.includes("/uas/login") || url.includes("authwall")) {
    return true;
  }
  const hasPasswordField = Boolean(document.querySelector('input[type="password"]'));
  const text = (document.body?.innerText || "").toLowerCase();
  if (hasPasswordField && (text.includes("sign in") || text.includes("log in"))) {
    return true;
  }
  return false;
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

function findActiveFormContainer() {
  return (
    document.querySelector(".jobs-easy-apply-modal") ||
    document.querySelector("mat-dialog-container, .mat-mdc-dialog-container") ||
    document.querySelector("[role='dialog']") ||
    document.querySelector(".modal-dialog, .reg_form, main form, form")
  );
}

function readEasyApplyFields() {
  const container = findActiveFormContainer();
  if (!container) return [];
  const fields = [];
  const inputs = container.querySelectorAll("input, select, textarea");
  for (const el of inputs) {
    if (el.type === "hidden" || el.type === "file" || el.disabled) continue;
    const rect = el.getBoundingClientRect?.();
    if (rect && rect.width === 0 && rect.height === 0) continue;

    const id = el.id || el.name || `field_${fields.length}`;
    const labelEl =
      (el.id && container.querySelector(`label[for="${CSS.escape(el.id)}"]`)) ||
      el.closest("div, mat-form-field, .form-group")?.querySelector("label, legend, span");
    const label = (
      labelEl?.textContent ||
      el.getAttribute("aria-label") ||
      el.placeholder ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim();
    if (!label) continue;

    let type = "text";
    if (el.tagName === "SELECT") type = "select";
    else if (el.type === "radio") type = "radio";
    else if (el.type === "checkbox") type = "checkbox";
    else if (el.type === "number") type = "number";

    const currentVal = String(el.value || "").trim();
    if (currentVal && el.type !== "radio" && el.type !== "checkbox") continue;

    // Auto-check standard terms/consent checkboxes cleanly so Submit isn't blocked
    if (el.type === "checkbox" && /agree|terms|confirm|declare|consent/i.test(label)) {
      if (!el.checked) {
        el.checked = true;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
      continue;
    }

    fields.push({ key: id, label, type, required: el.required });
  }

  // Flag empty required file uploads unless a resume chip/preview is already attached
  const fileInputs = container.querySelectorAll('input[type="file"]');
  for (const f of fileInputs) {
    if (f.required && (!f.files || f.files.length === 0)) {
      const containerText = (container.textContent || "").toLowerCase();
      if (!containerText.includes(".pdf") && !containerText.includes("uploaded")) {
        fields.push({
          key: f.id || f.name || "resume_file_upload",
          label: "Resume PDF file upload required manually",
          type: "text",
          required: true,
        });
      }
    }
  }
  return fields;
}

function fillEasyApplyFields(filledMap) {
  const container = findActiveFormContainer();
  if (!container) return 0;
  let filledCount = 0;
  for (const [key, val] of Object.entries(filledMap || {})) {
    const el =
      container.querySelector(`#${CSS.escape(key)}`) ||
      container.querySelector(`[name="${CSS.escape(key)}"]`);
    if (!el) continue;
    if (el.type === "checkbox") {
      el.checked = /^(yes|true|1)$/i.test(String(val));
    } else {
      el.value = val;
    }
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

function isElementVisible(el) {
  if (!el) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return false;
  const rect = el.getBoundingClientRect?.();
  return Boolean(rect && rect.width > 0 && rect.height > 0);
}

function isAlreadyAppliedPage() {
  const bodyText = (document.body?.innerText || "").toLowerCase();
  return (
    bodyText.includes("you have already applied") ||
    bodyText.includes("already registered") ||
    bodyText.includes("successfully registered") ||
    bodyText.includes("application submitted")
  );
}

function openEasyApplyModal() {
  if (hasSecurityChallenge()) {
    return { captchaDetected: true, loginRequired: false, alreadyApplied: false, closed: false, opened: false };
  }
  if (isLoginRequired()) {
    return { captchaDetected: false, loginRequired: true, alreadyApplied: false, closed: false, opened: false };
  }

  if (isAlreadyAppliedPage()) {
    return { captchaDetected: false, loginRequired: false, alreadyApplied: true, closed: false, opened: false };
  }
  const bodyText = (document.body?.innerText || "").toLowerCase();
  if (
    bodyText.includes("registration closed") ||
    bodyText.includes("applications closed") ||
    bodyText.includes("opportunity expired")
  ) {
    return { captchaDetected: false, loginRequired: false, alreadyApplied: false, closed: true, opened: false };
  }

  const isUnstop = window.location.hostname.includes("unstop.com");
  const candidates = Array.from(document.querySelectorAll("button, a, [role='button']")).filter(
    (b) => isElementVisible(b) && !b.disabled && b.getAttribute("aria-disabled") !== "true"
  );

  const btn = isUnstop
    ? candidates.find((b) =>
        /^(register|apply now|quick apply|apply)(\s|$)/i.test(
          (b.textContent || "").replace(/\s+/g, " ").trim()
        )
      ) ||
      candidates.find((b) =>
        /register|apply now|quick apply/i.test((b.textContent || "").replace(/\s+/g, " ").trim())
      )
    : candidates.find((b) => Boolean(b.closest(".jobs-apply-button--top-card"))) ||
      candidates.find((b) => /easy apply/i.test((b.textContent || "").replace(/\s+/g, " ").trim()));

  if (!btn) {
    // Check if form container is already open directly on /register page
    if (findActiveFormContainer()) {
      return { captchaDetected: false, loginRequired: false, alreadyApplied: false, closed: false, opened: true };
    }
    return { captchaDetected: false, loginRequired: false, alreadyApplied: false, closed: false, opened: false };
  }
  btn.click();
  return { captchaDetected: false, loginRequired: false, alreadyApplied: false, closed: false, opened: true };
}

function clickSubmitOrNext() {
  const container = findActiveFormContainer();
  const isEnabled = (b) =>
    isElementVisible(b) && !b.disabled && b.getAttribute("aria-disabled") !== "true";

  // Check both active form container AND fixed footer bars on Unstop (/register bottom Next/Submit bar)
  const searchRoots = container && container !== document.body ? [container, document.body] : [document.body];

  for (const root of searchRoots) {
    const buttons = Array.from(root.querySelectorAll("button, [role='button']")).filter(isEnabled);

    const submitBtn = buttons.find((b) =>
      /^(submit application|complete registration|confirm registration|confirm & submit|submit|confirm|register now)$/i.test(
        (b.textContent || "").replace(/\s+/g, " ").trim()
      )
    );
    if (submitBtn) {
      submitBtn.click();
      return { submitted: true, advanced: false };
    }

    const nextBtn = buttons.find((b) =>
      /^(next|continue|review|save & next|save and next|proceed)$/i.test(
        (b.textContent || "").replace(/\s+/g, " ").trim()
      )
    );
    if (nextBtn) {
      nextBtn.click();
      return { submitted: false, advanced: true };
    }
  }

  return { submitted: false, advanced: false };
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
      loginRequired: isLoginRequired(),
      alreadyApplied: isAlreadyAppliedPage(),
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
