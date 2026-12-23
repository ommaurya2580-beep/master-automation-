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

function isElementVisible(el) {
  if (!el) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
    return false;
  }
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

// Registry of non-native custom Angular/Unstop widgets detected during current scan
const customWidgetRegistry = new Map();

function autoAcceptConsentCheckboxes(rootContainer) {
  const scopes =
    rootContainer && rootContainer !== document.body
      ? [rootContainer, document.body]
      : [document.body];

  for (const scope of scopes) {
    // 1. Standard or hidden <input type="checkbox"> (e.g. Angular mat-checkbox / styled label checkbox)
    const inputs = scope.querySelectorAll('input[type="checkbox"]');
    for (const cb of inputs) {
      if (cb.checked) continue;
      const wrapper =
        cb.closest("mat-checkbox, label, .checkbox, .form-group, .terms, div") || cb.parentElement;
      const txt = (wrapper?.textContent || cb.getAttribute("aria-label") || "").trim();
      if (/agree|terms|condition|privacy|confirm|declare|consent|policy|acknowledge/i.test(txt)) {
        const clickTarget =
          cb.closest("label") ||
          wrapper?.querySelector("label, .mdc-checkbox, .mat-checkbox-inner-container") ||
          cb;
        try {
          clickTarget.click();
        } catch {}
        if (!cb.checked) {
          cb.checked = true;
          cb.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
    }

    // 2. Custom role="checkbox" or <mat-checkbox> without native checked sync
    const customBoxes = scope.querySelectorAll("mat-checkbox, [role='checkbox']");
    for (const box of customBoxes) {
      const checked =
        box.getAttribute("aria-checked") === "true" ||
        box.classList.contains("mat-checkbox-checked") ||
        box.classList.contains("mat-mdc-checkbox-checked");
      if (checked) continue;
      const txt = (box.closest("div, label")?.textContent || box.textContent || "").trim();
      if (/agree|terms|condition|privacy|confirm|declare|consent|policy|acknowledge/i.test(txt)) {
        try {
          (box.querySelector("label, input") || box).click();
        } catch {}
      }
    }
  }
}

function isChipSelected(chip) {
  if (!chip) return false;
  if (
    chip.getAttribute("aria-pressed") === "true" ||
    chip.getAttribute("aria-checked") === "true" ||
    chip.classList.contains("active") ||
    chip.classList.contains("selected") ||
    chip.classList.contains("checked")
  ) {
    return true;
  }
  const innerInput = chip.querySelector("input[type='radio'], input[type='checkbox']");
  if (innerInput?.checked) return true;
  try {
    const st = window.getComputedStyle(chip);
    const border = st.borderColor || "";
    const bg = st.backgroundColor || "";
    // Unstop highlights selected chips in blue (rgb with strong blue channel and low red channel)
    const blueHighlight = (colorStr) => {
      const m = colorStr.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
      if (!m) return false;
      const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
      return b > 170 && r < 80 && g > 70;
    };
    if (blueHighlight(border) || blueHighlight(bg)) return true;
  } catch {}
  return false;
}

function detectCustomWidgets(container) {
  const fields = [];
  customWidgetRegistry.clear();

  // Detect Unstop custom Angular dropdowns ("Course Specialization *", etc.)
  const selectTriggers = container.querySelectorAll(
    "mat-select, ng-select, [role='combobox'], [aria-haspopup='listbox'], .ng-select, .select-box, .custom-select"
  );
  let selectIdx = 0;
  for (const trig of selectTriggers) {
    if (!isElementVisible(trig)) continue;
    const textVal = (trig.textContent || "").replace(/\s+/g, " ").trim();
    const looksUnselected =
      !textVal || /^(select|choose|pick|--|none)(\s|$)/i.test(textVal);
    if (!looksUnselected) continue;

    const fieldBlock =
      trig.closest(".form-group, .field, mat-form-field, div[class*='field'], div") ||
      trig.parentElement;
    const labelNode = fieldBlock?.querySelector("label, .label, p, h4, span");
    const label = (
      labelNode?.textContent ||
      trig.getAttribute("aria-label") ||
      ""
    )
      .replace(/\s+/g, " ")
      .replace(/\*/g, "")
      .trim();
    if (!label || label.length > 80) continue;

    const key = `customselect_${selectIdx++}`;
    customWidgetRegistry.set(key, { kind: "dropdown", el: trig, label });
    fields.push({ key, label, type: "select", required: true });
  }

  // Fallback scan for div-based "Select" placeholders inside labeled blocks (like Unstop Course Specialization)
  if (selectIdx === 0) {
    const blocks = container.querySelectorAll("div, section");
    for (const blk of blocks) {
      if (blk.children.length > 6 || !isElementVisible(blk)) continue;
      const lbl = blk.querySelector(":scope > label, :scope > p, :scope > div.label");
      const labelTxt = (lbl?.textContent || "").replace(/\s+/g, " ").trim();
      if (!labelTxt || !labelTxt.includes("*") || labelTxt.length > 60) continue;
      const trigger = Array.from(blk.querySelectorAll("div, button, span")).find((cand) => {
        const t = (cand.textContent || "").trim();
        return /^(select|choose)$/i.test(t) && isElementVisible(cand);
      });
      if (!trigger) continue;
      const cleanLabel = labelTxt.replace(/\*/g, "").trim();
      const key = `customselect_${selectIdx++}`;
      customWidgetRegistry.set(key, { kind: "dropdown", el: trigger, label: cleanLabel });
      fields.push({ key, label: cleanLabel, type: "select", required: true });
    }
  }

  // Detect Unstop clickable chip / pill groups ("Graduating Year *", "Gender *", "Course Duration *")
  let chipIdx = 0;
  const candidateLabels = container.querySelectorAll("label, p, h4, span, div.label");
  const seenLabels = new Set();
  for (const lbl of candidateLabels) {
    const rawText = (lbl.textContent || "").replace(/\s+/g, " ").trim();
    if (!rawText || !rawText.includes("*") || rawText.length > 60) continue;
    const cleanLabel = rawText.replace(/\*/g, "").trim();
    if (!cleanLabel || seenLabels.has(cleanLabel.toLowerCase())) continue;

    // Skip Skills tag list (removable 'x' chips)
    if (/^skills?$/i.test(cleanLabel)) continue;

    const groupRoot = lbl.closest("div, section") || lbl.parentElement;
    if (!groupRoot) continue;

    const chips = Array.from(
      groupRoot.querySelectorAll("button, [role='button'], span.chip, label.chip, div.chip")
    ).filter((c) => {
      if (!isElementVisible(c)) return false;
      const t = (c.textContent || "").replace(/\s+/g, " ").trim();
      if (!t || t.length > 45 || t === cleanLabel || /close|next|submit/i.test(t)) return false;
      // Ignore skill tags with remove '×' buttons
      if (t.endsWith("×") || c.querySelector(".close, mat-icon")) return false;
      return true;
    });

    if (chips.length < 2 || chips.length > 12) continue;
    if (chips.some(isChipSelected)) continue;

    seenLabels.add(cleanLabel.toLowerCase());
    const key = `chipgroup_${chipIdx++}`;
    const options = chips.map((c) => (c.textContent || "").replace(/\s+/g, " ").trim());
    customWidgetRegistry.set(key, { kind: "chips", chips, options, label: cleanLabel });
    fields.push({ key, label: cleanLabel, type: "radio", options, required: true });
  }

  return fields;
}

function readEasyApplyFields() {
  const container = findActiveFormContainer();
  if (!container) return [];

  // Always auto-check Terms & Conditions / Privacy consent first (including hidden mat-checkbox inputs)
  autoAcceptConsentCheckboxes(container);

  const fields = [];
  const inputs = container.querySelectorAll("input, select, textarea");
  for (const el of inputs) {
    if (el.type === "hidden" || el.type === "file" || el.disabled) continue;
    if (el.type === "checkbox") continue; // Consent checkboxes handled above; others below if needed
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
      .replace(/\*/g, "")
      .trim();
    if (!label) continue;

    let type = "text";
    if (el.tagName === "SELECT") type = "select";
    else if (el.type === "radio") type = "radio";
    else if (el.type === "number") type = "number";

    const currentVal = String(el.value || "").trim();
    if (currentVal && el.type !== "radio") continue;

    fields.push({ key: id, label, type, required: el.required });
  }

  // Add custom Angular dropdowns ("Course Specialization") & chip pills ("Graduating Year")
  fields.push(...detectCustomWidgets(container));

  // Flag empty required file uploads unless a resume PDF chip is already attached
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

function sleepMs(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function normalizeTextTokens(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function findBestOptionElement(options, targetValue) {
  const normTarget = normalizeTextTokens(targetValue);
  if (!normTarget) return null;

  const aliases = [normTarget];
  if (/computer science|cse/i.test(targetValue)) {
    aliases.push("computer science", "computer science and engineering", "cse", "cs");
  }
  if (/artificial intelligence|ai.*ml|machine learning/i.test(targetValue)) {
    aliases.push("artificial intelligence", "ai and ml", "aiml", "machine learning");
  }
  if (/information technology|\bit\b/i.test(targetValue)) {
    aliases.push("information technology", "it");
  }
  if (/b\.?tech|b\.?e\b|bachelor.*tech/i.test(targetValue)) {
    aliases.push("b tech", "b tech be", "bachelor of technology");
  }

  let bestEl = null;
  let bestScore = 0;

  for (const opt of options) {
    const raw = (opt.textContent || "").replace(/\s+/g, " ").trim();
    const normOpt = normalizeTextTokens(raw);
    if (!normOpt) continue;

    for (const alias of aliases) {
      if (normOpt === alias) return opt;
      if (normOpt.includes(alias) || alias.includes(normOpt)) {
        const sc = Math.min(normOpt.length, alias.length) + 20;
        if (sc > bestScore) {
          bestScore = sc;
          bestEl = opt;
        }
      }
      const targetWords = alias.split(" ").filter((w) => w.length > 2);
      if (targetWords.length > 0) {
        const hits = targetWords.filter((w) => normOpt.includes(w)).length;
        if (hits === targetWords.length && hits * 10 > bestScore) {
          bestScore = hits * 10;
          bestEl = opt;
        }
      }
    }
  }
  return bestEl;
}

async function fillEasyApplyFields(filledMap) {
  const container = findActiveFormContainer() || document.body;
  if (!container) return 0;
  autoAcceptConsentCheckboxes(container);

  let filledCount = 0;
  for (const [key, val] of Object.entries(filledMap || {})) {
    const custom = customWidgetRegistry.get(key);
    if (custom?.kind === "chips") {
      const targetChip = findBestOptionElement(custom.chips, val);
      if (targetChip) {
        targetChip.click();
        filledCount++;
        await sleepMs(180);
      }
      continue;
    }

    if (custom?.kind === "dropdown") {
      try {
        custom.el.click();
        await sleepMs(400);
        const optEls = Array.from(
          document.querySelectorAll(
            ".cdk-overlay-container mat-option, .cdk-overlay-container [role='option'], .ng-dropdown-panel .ng-option, .dropdown-menu li, [role='listbox'] [role='option'], [role='listbox'] li"
          )
        ).filter(isElementVisible);
        const matchOpt = findBestOptionElement(optEls, val);
        if (matchOpt) {
          matchOpt.click();
          filledCount++;
          await sleepMs(220);
        } else {
          // Close dropdown safely if no match found
          document.body.click();
        }
      } catch {}
      continue;
    }

    const el =
      container.querySelector(`#${CSS.escape(key)}`) ||
      container.querySelector(`[name="${CSS.escape(key)}"]`);
    if (!el) continue;
    if (el.tagName === "SELECT") {
      const optEls = Array.from(el.options || []);
      const match = findBestOptionElement(optEls, val);
      if (match) {
        el.value = match.value;
      }
    } else if (el.type === "checkbox") {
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
  autoAcceptConsentCheckboxes(container || document.body);

  const isEnabled = (b) =>
    isElementVisible(b) && !b.disabled && b.getAttribute("aria-disabled") !== "true";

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
    void fillEasyApplyFields(msg.filled || {}).then((filledCount) =>
      sendResponse({ filledCount })
    );
    return true;
  }
  if (msg?.type === "CLICK_SUBMIT_OR_NEXT") {
    sendResponse(clickSubmitOrNext());
    return true;
  }
  return false;
});
