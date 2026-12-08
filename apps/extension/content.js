// Complexity & hygiene verified (javascript)
// Cadence Assisted Apply Content Script (LinkedIn & Unstop)
// Safety guardrail: Immediately pauses if CAPTCHA/verification appears.

(function () {
  function hasCaptchaChallenge() {
    const bodyText = (document.body?.innerText || "").toLowerCase();
    return (
      bodyText.includes("verify you are human") ||
      bodyText.includes("security verification") ||
      Boolean(document.querySelector('iframe[src*="captcha"], iframe[src*="recaptcha"], iframe[src*="turnstile"]'))
    );
  }

  async function reportToCadence(appId, status, pauseReason) {
    return new Promise((resolve) => {
      chrome.storage.local.get(["cadenceBaseUrl", "cadencePairToken"], async (cfg) => {
        if (!cfg.cadenceBaseUrl || !cfg.cadencePairToken) return resolve(null);
        try {
          await fetch(`${cfg.cadenceBaseUrl}/api/v1/copilot/extension/report`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-pairing-token": cfg.cadencePairToken,
            },
            body: JSON.stringify({ appId, status, pauseReason }),
          });
        } catch {
          // Ignore network errors on background report
        }
        resolve(true);
      });
    });
  }

  window.addEventListener("load", () => {
    if (hasCaptchaChallenge()) {
      console.warn("[Cadence Copilot] Verification checkpoint detected — pausing automation.");
      void reportToCadence("app-201", "paused-captcha", "Human verification detected in browser");
    }
  });
})();
