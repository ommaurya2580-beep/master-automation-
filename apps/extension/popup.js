const baseUrlInput = document.getElementById("baseUrl");
const pairTokenInput = document.getElementById("pairToken");
const statusDiv = document.getElementById("status");
const saveBtn = document.getElementById("saveBtn");

chrome.storage.local.get(["cadenceBaseUrl", "cadencePairToken"], (res) => {
  if (res.cadenceBaseUrl) baseUrlInput.value = res.cadenceBaseUrl;
  if (res.cadencePairToken) pairTokenInput.value = res.cadencePairToken;
});

saveBtn.addEventListener("click", async () => {
  const baseUrl = (baseUrlInput.value || "").trim().replace(/\/+$/, "");
  const pairToken = (pairTokenInput.value || "").trim();
  if (!baseUrl || !pairToken) {
    statusDiv.textContent = "Enter both Deployment URL and Pairing Token.";
    return;
  }

  chrome.storage.local.set({
    cadenceBaseUrl: baseUrl,
    cadencePairToken: pairToken,
  });

  statusDiv.textContent = "Syncing queue...";
  try {
    const res = await fetch(`${baseUrl}/api/v1/copilot/extension/queue`, {
      headers: { "x-pairing-token": pairToken },
    });
    if (!res.ok) {
      statusDiv.textContent = `Pairing failed (${res.status}). Check token.`;
      return;
    }
    const data = await res.json();
    const count = Array.isArray(data.queued) ? data.queued.length : 0;
    statusDiv.textContent = `Connected. ${count} queued application(s) ready in browser.`;
  } catch {
    statusDiv.textContent = "Unable to reach Cadence server.";
  }
});
