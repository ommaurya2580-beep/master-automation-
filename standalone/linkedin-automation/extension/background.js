const ALARM_NAME = "linkedin_auto_poll";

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
    void runDueCycle(false);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "RUN_DUE_NOW") {
    void runDueCycle(Boolean(msg.force)).then((message) => sendResponse({ message }));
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

  if (platform === "UNSTOP" || platform === "BOTH") {
    const q = encodeURIComponent(
      (schedule.roleKeywords && schedule.roleKeywords[0]) || "developer intern"
    );
    const section = schedule.jobType === "FULL_TIME" ? "jobs" : "internships";
    targets.push({
      platform: "UNSTOP",
      url: `https://unstop.com/${section}?search=${q}`,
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

async function processEasyApplyJob(apiUrl, pairingToken, job, autoSubmit) {
  const tab = await chrome.tabs.create({ url: job.jobUrl, active: true });
  await waitForTabComplete(tab.id, 12000);
  await sleep(randomDelay(2500, 4000));

  const openRes = await chrome.tabs
    .sendMessage(tab.id, { type: "OPEN_EASY_APPLY" })
    .catch(() => null);

  if (!openRes || openRes.captchaDetected) {
    await reportJob(apiUrl, pairingToken, {
      jobId: job.id,
      status: "PAUSED_CAPTCHA",
      notes: "Security verification / CAPTCHA detected",
    });
    await chrome.storage.local.set({
      paused: true,
      lastStatus: "Paused: security check/CAPTCHA detected. Complete manually.",
    });
    return { paused: true };
  }

  if (!openRes.opened) {
    await reportJob(apiUrl, pairingToken, {
      jobId: job.id,
      status: "SKIPPED",
      notes: "Easy Apply / Quick Apply button not available on page",
    });
    await chrome.tabs.remove(tab.id).catch(() => {});
    return { paused: false };
  }

  await sleep(randomDelay(1800, 3000));
  const readRes = await chrome.tabs
    .sendMessage(tab.id, { type: "READ_MODAL_FIELDS" })
    .catch(() => ({ fields: [] }));

  const planRes = await fetch(`${apiUrl}/api/extension/fill-plan`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-pairing-token": pairingToken,
    },
    body: JSON.stringify({ jobId: job.id, fields: readRes.fields || [] }),
  });
  const plan = await planRes.json();

  if (plan.filled && Object.keys(plan.filled).length > 0) {
    await chrome.tabs
      .sendMessage(tab.id, { type: "FILL_MODAL_FIELDS", filled: plan.filled })
      .catch(() => {});
  }

  if (!plan.readyToSubmit) {
    await reportJob(apiUrl, pairingToken, {
      jobId: job.id,
      status: "NEEDS_USER_INPUT",
      filledAnswers: plan.filled || {},
      missingQuestions: plan.missing || [],
      notes: "Waiting for user to answer unmapped fields",
    });
    return { paused: false };
  }

  if (!autoSubmit) {
    return { paused: false };
  }

  await sleep(randomDelay(2500, 4500));
  const submitRes = await chrome.tabs
    .sendMessage(tab.id, { type: "CLICK_SUBMIT_OR_NEXT" })
    .catch(() => ({ submitted: false }));

  if (submitRes?.submitted) {
    await reportJob(apiUrl, pairingToken, {
      jobId: job.id,
      status: "APPLIED",
      filledAnswers: plan.filled || {},
      notes: "Submitted via Easy Apply",
    });
    await sleep(2000);
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
  return { paused: false };
}

async function runDueCycle(force) {
  const cfg = await chrome.storage.local.get(["apiUrl", "pairingToken", "paused"]);
  if (cfg.paused) return "Paused by user.";
  if (!cfg.apiUrl || !cfg.pairingToken) return "Extension not paired yet.";

  try {
    const dueRes = await fetch(
      `${cfg.apiUrl}/api/extension/due-tasks${force ? "?force=1" : ""}`,
      { headers: { "x-pairing-token": cfg.pairingToken } }
    );
    if (!dueRes.ok) return `API error: ${dueRes.status}`;
    const due = await dueRes.json();

    let totalExtracted = 0;
    let totalInserted = 0;

    if (due.dueSchedules && due.dueSchedules.length > 0) {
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

    const autoSchedule = (due.dueSchedules || []).find((s) => s.mode === "AUTO");
    if (due.applyQueue && due.applyQueue.length > 0 && due.remainingQuota > 0) {
      const nextJob = due.applyQueue[0];
      const res = await processEasyApplyJob(
        cfg.apiUrl,
        cfg.pairingToken,
        nextJob,
        Boolean(autoSchedule)
      );
      if (res.paused) return "Paused due to platform security check.";
    }

    const msg =
      totalExtracted > 0
        ? `Synced ${due.istSlot}: ${totalExtracted} scanned (${totalInserted} new). Quota left: ${due.remainingQuota}.`
        : `Synced ${due.istSlot}. No new due cards yet. Quota left: ${due.remainingQuota}.`;
    await chrome.storage.local.set({ lastStatus: msg });
    return msg;
  } catch (err) {
    const msg = `Sync error: ${err.message}`;
    await chrome.storage.local.set({ lastStatus: msg });
    return msg;
  }
}
