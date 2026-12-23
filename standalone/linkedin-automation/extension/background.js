const ALARM_NAME = "linkedin_auto_poll";
let isCycleRunning = false;

function ensureAlarm() {
  chrome.alarms.get(ALARM_NAME, (existing) => {
    if (!existing) {
      chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
    }
  });
}

ensureAlarm();

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    void runDueCycle({ force: false, applyOnly: false, applyNow: false, batchCount: 1 });
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "RUN_DUE_NOW") {
    void runDueCycle({
      force: Boolean(msg.force),
      applyOnly: Boolean(msg.applyOnly),
      applyNow: Boolean(msg.applyNow),
      batchCount: Math.min(10, Math.max(1, Number(msg.batchCount || 1))),
      jobId: msg.jobId ? String(msg.jobId) : "",
    }).then((message) => sendResponse({ message }));
    return true;
  }
  return false;
});

function buildSearchTargets(schedule) {
  const targets = [];
  const platform = schedule.platform || "LINKEDIN";
  const keywords = (schedule.roleKeywords || []).join(" OR ");
  const location = (schedule.locations && schedule.locations[0]) || "India";

  if (platform === "LINKEDIN" || platform === "BOTH") {
    const params = new URLSearchParams({ keywords, location });
    if (schedule.easyApplyOnly) params.set("f_AL", "true");
    if (schedule.datePosted === "PAST_24H") params.set("f_TPR", "r86400");
    else if (schedule.datePosted === "PAST_WEEK") params.set("f_TPR", "r604800");
    if (schedule.jobType === "INTERNSHIP") params.set("f_E", "1");
    targets.push({
      platform: "LINKEDIN",
      url: `https://www.linkedin.com/jobs/search/?${params.toString()}`,
    });
  }

  return targets;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function randomDelay(minMs, maxMs) {
  return minMs + Math.floor(Math.random() * (maxMs - minMs));
}

function waitForTabComplete(tabId, timeoutMs = 12000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    };
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === "complete") {
        finish();
      }
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    setTimeout(finish, timeoutMs);
  });
}

async function extractWithRetries(tabId, platform) {
  await waitForTabComplete(tabId, 12000);
  await sleep(2200);
  for (let attempt = 0; attempt < 4; attempt++) {
    const extracted = await chrome.tabs
      .sendMessage(tabId, { type: "EXTRACT_JOBS", platform })
      .catch(() => null);
    if (extracted?.captchaDetected) return extracted;
    if (Array.isArray(extracted?.jobs) && extracted.jobs.length > 0) {
      return extracted;
    }
    await sleep(2200);
  }
  return { captchaDetected: false, jobs: [] };
}

async function reportJob(apiUrl, pairingToken, payload) {
  await fetch(`${apiUrl}/api/extension/report`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-pairing-token": pairingToken,
    },
    body: JSON.stringify(payload),
  }).catch(() => {});
}

async function processSingleApplication(apiUrl, pairingToken, job, autoSubmit) {
  const tab = await chrome.tabs.create({ url: job.jobUrl, active: false });
  const closeTabSafely = async () => {
    await chrome.tabs.remove(tab.id).catch(() => {});
  };

  try {
    await waitForTabComplete(tab.id, 14000);
    await sleep(randomDelay(2500, 3800));

    const openRes = await chrome.tabs
      .sendMessage(tab.id, { type: "OPEN_EASY_APPLY" })
      .catch(() => null);

    if (!openRes) {
      await reportJob(apiUrl, pairingToken, {
        jobId: job.id,
        status: "NEEDS_USER_INPUT",
        missingQuestions: ["Page did not expose extension form — open link to review"],
        notes: "Content script did not respond",
      });
      await closeTabSafely();
      return { paused: false, outcome: "NEEDS_USER_INPUT" };
    }

    if (openRes.captchaDetected) {
      await reportJob(apiUrl, pairingToken, {
        jobId: job.id,
        status: "PAUSED_CAPTCHA",
        notes: "Security verification / CAPTCHA detected",
      });
      await chrome.storage.local.set({
        paused: true,
        lastStatus: "Paused: security check/CAPTCHA detected. Complete manually.",
      });
      await closeTabSafely();
      return { paused: true, outcome: "PAUSED_CAPTCHA" };
    }

    if (openRes.loginRequired) {
      await reportJob(apiUrl, pairingToken, {
        jobId: job.id,
        status: "NEEDS_USER_INPUT",
        missingQuestions: [`Sign in to ${job.platform} in Chrome browser, then click Retry`],
        notes: "Platform login required",
      });
      await closeTabSafely();
      return { paused: false, outcome: "NEEDS_USER_INPUT" };
    }

    if (openRes.alreadyApplied) {
      await reportJob(apiUrl, pairingToken, {
        jobId: job.id,
        status: "APPLIED",
        notes: "Already submitted on platform",
      });
      await closeTabSafely();
      return { paused: false, outcome: "APPLIED" };
    }

    if (openRes.closed) {
      await reportJob(apiUrl, pairingToken, {
        jobId: job.id,
        status: "SKIPPED",
        notes: "Registration / application closed on platform",
      });
      await closeTabSafely();
      return { paused: false, outcome: "SKIPPED" };
    }

    if (!openRes.opened) {
      await reportJob(apiUrl, pairingToken, {
        jobId: job.id,
        status: "NEEDS_USER_INPUT",
        missingQuestions: ["External application URL or custom registration portal"],
        notes: "No instant Easy Apply / Quick Register button found",
      });
      await closeTabSafely();
      return { paused: false, outcome: "NEEDS_USER_INPUT" };
    }

    // Wait briefly in case Unstop Register navigates or renders an Angular dialog
    await sleep(2200);

    const filledSummary = {};
    for (let step = 0; step < 5; step++) {
      const readRes = await chrome.tabs
        .sendMessage(tab.id, { type: "READ_MODAL_FIELDS" })
        .catch(() => ({ fields: [], captchaDetected: false, loginRequired: false }));

      if (readRes?.captchaDetected) {
        await reportJob(apiUrl, pairingToken, {
          jobId: job.id,
          status: "PAUSED_CAPTCHA",
          notes: "CAPTCHA detected mid-application",
        });
        await chrome.storage.local.set({
          paused: true,
          lastStatus: "Paused: CAPTCHA detected mid-form.",
        });
        await closeTabSafely();
        return { paused: true, outcome: "PAUSED_CAPTCHA" };
      }

      if (readRes?.loginRequired) {
        await reportJob(apiUrl, pairingToken, {
          jobId: job.id,
          status: "NEEDS_USER_INPUT",
          missingQuestions: [`Sign in to ${job.platform} in Chrome browser, then click Retry`],
          notes: "Login modal opened after clicking Register",
        });
        await closeTabSafely();
        return { paused: false, outcome: "NEEDS_USER_INPUT" };
      }

      const planRes = await fetch(`${apiUrl}/api/extension/fill-plan`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-pairing-token": pairingToken,
        },
        body: JSON.stringify({ jobId: job.id, fields: readRes?.fields || [] }),
      });
      const plan = await planRes.json();

      if (plan.filled && Object.keys(plan.filled).length > 0) {
        Object.assign(filledSummary, plan.filled);
        await chrome.tabs
          .sendMessage(tab.id, { type: "FILL_MODAL_FIELDS", filled: plan.filled })
          .catch(() => {});
        await sleep(900);
      }

      if (!plan.readyToSubmit) {
        await reportJob(apiUrl, pairingToken, {
          jobId: job.id,
          status: "NEEDS_USER_INPUT",
          filledAnswers: filledSummary,
          missingQuestions: plan.missing || ["Extra custom questions need your answer"],
          notes: "Moved to Needs Extra Details list automatically",
        });
        await closeTabSafely();
        return { paused: false, outcome: "NEEDS_USER_INPUT" };
      }

      if (!autoSubmit) {
        await reportJob(apiUrl, pairingToken, {
          jobId: job.id,
          status: "FORM_FILLED_READY",
          filledAnswers: filledSummary,
          notes: "Form pre-filled; ready for 1-click submit",
        });
        await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
        return { paused: false, outcome: "FORM_FILLED_READY" };
      }

      await sleep(randomDelay(1400, 2400));
      const clickRes = await chrome.tabs
        .sendMessage(tab.id, { type: "CLICK_SUBMIT_OR_NEXT" })
        .catch(() => ({ submitted: false, advanced: false }));

      if (clickRes?.submitted) {
        await reportJob(apiUrl, pairingToken, {
          jobId: job.id,
          status: "APPLIED",
          filledAnswers: filledSummary,
          notes: `Auto-submitted cleanly on step ${step + 1}`,
        });
        await sleep(2200);
        await closeTabSafely();
        return { paused: false, outcome: "APPLIED" };
      }

      if (!clickRes?.advanced) {
        await reportJob(apiUrl, pairingToken, {
          jobId: job.id,
          status: "NEEDS_USER_INPUT",
          filledAnswers: filledSummary,
          missingQuestions: ["Multi-step form or resume upload requires one-time manual review"],
          notes: "Could not find enabled Next/Submit button; moved to Needs Extra Details",
        });
        await closeTabSafely();
        return { paused: false, outcome: "NEEDS_USER_INPUT" };
      }

      await sleep(1800);
    }

    await reportJob(apiUrl, pairingToken, {
      jobId: job.id,
      status: "NEEDS_USER_INPUT",
      filledAnswers: filledSummary,
      missingQuestions: ["Form exceeded 5 steps — review manually"],
      notes: "Step limit reached safely",
    });
    await closeTabSafely();
    return { paused: false, outcome: "NEEDS_USER_INPUT" };
  } catch (err) {
    await closeTabSafely();
    return { paused: false, outcome: `ERROR: ${err.message}` };
  }
}

async function runDueCycle({
  force = false,
  applyOnly = false,
  applyNow = false,
  batchCount = 1,
  jobId = "",
} = {}) {
  if (isCycleRunning) {
    return "Cycle already running — waiting for current job to finish.";
  }
  const cfg = await chrome.storage.local.get(["apiUrl", "pairingToken", "paused"]);
  if (cfg.paused && !applyNow) return "Paused by user.";
  if (cfg.paused && applyNow) {
    await chrome.storage.local.set({ paused: false });
  }
  if (!cfg.apiUrl || !cfg.pairingToken) return "Extension not paired yet.";

  isCycleRunning = true;
  try {
    const qs = new URLSearchParams();
    if (force) qs.set("force", "1");
    if (applyNow) qs.set("applyNow", "1");
    if (jobId) qs.set("jobId", jobId);

    const dueRes = await fetch(
      `${cfg.apiUrl}/api/extension/due-tasks${qs.toString() ? `?${qs.toString()}` : ""}`,
      { headers: { "x-pairing-token": cfg.pairingToken } }
    );
    if (!dueRes.ok) return `API error: ${dueRes.status}`;
    const due = await dueRes.json();

    let totalExtracted = 0;
    let totalInserted = 0;

    if (!applyOnly && !jobId && due.dueSchedules && due.dueSchedules.length > 0) {
      for (const schedule of due.dueSchedules) {
        const targets = buildSearchTargets(schedule);
        for (const target of targets) {
          const tab = await chrome.tabs.create({ url: target.url, active: false });
          const extracted = await extractWithRetries(tab.id, target.platform);
          await chrome.tabs.remove(tab.id).catch(() => {});

          if (extracted?.captchaDetected) {
            await chrome.storage.local.set({
              paused: true,
              lastStatus: `Paused: ${target.platform} security check/CAPTCHA detected. Complete manually.`,
            });
            return `Paused due to ${target.platform} security check.`;
          }
          if (Array.isArray(extracted?.jobs) && extracted.jobs.length > 0) {
            totalExtracted += extracted.jobs.length;
            const ingestRes = await fetch(`${cfg.apiUrl}/api/jobs/ingest`, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-pairing-token": cfg.pairingToken,
              },
              body: JSON.stringify({
                scheduleId: schedule.id,
                platform: target.platform,
                jobs: extracted.jobs,
              }),
            });
            const ingJson = await ingestRes.json().catch(() => ({}));
            totalInserted += Number(ingJson.insertedCount || 0);
          }
        }
      }
    }

    let appliedCount = 0;
    let needsInputCount = 0;
    let lastOutcome = "";
    const iterations = jobId ? 1 : Math.min(batchCount, Math.max(1, Number(due.remainingQuota || 1)));

    for (let i = 0; i < iterations; i++) {
      let currentDue = due;
      if (i > 0) {
        const q2 = new URLSearchParams();
        if (applyNow) q2.set("applyNow", "1");
        const r2 = await fetch(
          `${cfg.apiUrl}/api/extension/due-tasks${q2.toString() ? `?${q2.toString()}` : ""}`,
          { headers: { "x-pairing-token": cfg.pairingToken } }
        );
        if (!r2.ok) break;
        currentDue = await r2.json();
      }
      if (!currentDue.applyQueue || currentDue.applyQueue.length === 0 || currentDue.remainingQuota <= 0) {
        break;
      }

      const nextJob = currentDue.applyQueue[0];
      const res = await processSingleApplication(
        cfg.apiUrl,
        cfg.pairingToken,
        nextJob,
        Boolean(applyNow || currentDue.autoModeEnabled)
      );
      lastOutcome = `${nextJob.company} -> ${res.outcome}`;
      if (res.paused) {
        return `Paused due to security check on ${nextJob.company}.`;
      }
      if (res.outcome === "APPLIED") appliedCount++;
      else if (res.outcome === "NEEDS_USER_INPUT") needsInputCount++;
      else if (res.outcome === "FORM_FILLED_READY") break;

      if (i + 1 < iterations) {
        await sleep(randomDelay(2500, 4000));
      }
    }

    const parts = [];
    if (totalExtracted > 0) {
      parts.push(`LinkedIn: ${totalExtracted} scanned (${totalInserted} new)`);
    }
    if (appliedCount > 0 || needsInputCount > 0 || lastOutcome) {
      parts.push(`Auto-Apply: ${appliedCount} submitted, ${needsInputCount} moved to Extra Details (${lastOutcome})`);
    } else {
      parts.push(`Synced ${due.istSlot} · No pending items`);
    }
    const msg = `${parts.join(" · ")}. Quota left: ${Math.max(0, due.remainingQuota - appliedCount)}.`;
    await chrome.storage.local.set({ lastStatus: msg });
    return msg;
  } catch (err) {
    const msg = `Sync error: ${err.message}`;
    await chrome.storage.local.set({ lastStatus: msg });
    return msg;
  } finally {
    isCycleRunning = false;
  }
}
