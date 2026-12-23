window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  const data = event.data;
  if (!data || data.source !== "cadence-copilot-web") return;

  if (data.type === "PING_EXTENSION") {
    chrome.storage.local.get(["pairingToken", "paused", "lastStatus"], (cfg) => {
      window.postMessage(
        {
          source: "cadence-copilot-ext",
          type: "EXTENSION_PONG",
          version: "1.4.0",
          paired: Boolean(cfg?.pairingToken),
          paused: Boolean(cfg?.paused),
          lastStatus: cfg?.lastStatus || "",
        },
        "*"
      );
    });
    return;
  }

  if (data.type === "RUN_DUE_NOW") {
    chrome.runtime.sendMessage(
      {
        type: "RUN_DUE_NOW",
        force: Boolean(data.force),
        applyOnly: Boolean(data.applyOnly),
        applyNow: Boolean(data.applyNow),
        batchCount: Number(data.batchCount || 1),
        jobId: data.jobId ? String(data.jobId) : "",
      },
      (resp) => {
        window.postMessage(
          {
            source: "cadence-copilot-ext",
            type: "RUN_RESULT",
            message: resp?.message || chrome.runtime.lastError?.message || "Triggered",
          },
          "*"
        );
      }
    );
  }
});
