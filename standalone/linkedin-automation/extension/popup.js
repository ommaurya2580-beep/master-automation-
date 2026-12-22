const apiUrlEl = document.getElementById("apiUrl");
const tokenEl = document.getElementById("pairingToken");
const statusBox = document.getElementById("statusBox");
const connectBtn = document.getElementById("connectBtn");
const searchNowBtn = document.getElementById("searchNowBtn");
const togglePauseBtn = document.getElementById("togglePauseBtn");

async function loadState() {
  const data = await chrome.storage.local.get([
    "apiUrl",
    "pairingToken",
    "paused",
    "lastStatus",
  ]);
  apiUrlEl.value = data.apiUrl || "https://linkedin-auto-api-9p2y.onrender.com";
  tokenEl.value = data.pairingToken || "";
  togglePauseBtn.textContent = data.paused ? "Resume Automation" : "Pause Automation";
  if (data.lastStatus) statusBox.textContent = data.lastStatus;
}

connectBtn.addEventListener("click", async () => {
  const apiUrl = apiUrlEl.value.trim().replace(/\/+$/, "");
  const pairingToken = tokenEl.value.trim();
  if (!apiUrl || !pairingToken) {
    statusBox.textContent = "Please enter API URL and Pairing Token.";
    return;
  }
  statusBox.textContent = "Verifying pairing token...";
  try {
    const res = await fetch(`${apiUrl}/api/pairing/verify`, {
      method: "POST",
      headers: { "x-pairing-token": pairingToken },
    });
    const json = await res.json();
    if (!res.ok || !json.connected) {
      statusBox.textContent = `Failed: ${json.error || res.status}`;
      return;
    }
    const msg = `Connected as ${json.user?.email || "user"}`;
    await chrome.storage.local.set({ apiUrl, pairingToken, paused: false, lastStatus: msg });
    statusBox.textContent = msg;
    togglePauseBtn.textContent = "Pause Automation";
  } catch (err) {
    statusBox.textContent = `Network error: ${err.message}`;
  }
});

searchNowBtn.addEventListener("click", async () => {
  statusBox.textContent = "Triggering scheduled search on LinkedIn tab...";
  chrome.runtime.sendMessage({ type: "RUN_DUE_NOW", force: true }, (resp) => {
    statusBox.textContent = resp?.message || "Triggered.";
  });
});

togglePauseBtn.addEventListener("click", async () => {
  const data = await chrome.storage.local.get(["paused"]);
  const next = !data.paused;
  await chrome.storage.local.set({
    paused: next,
    lastStatus: next ? "Automation paused by user." : "Automation resumed.",
  });
  togglePauseBtn.textContent = next ? "Resume Automation" : "Pause Automation";
  statusBox.textContent = next ? "Automation paused." : "Automation resumed.";
});

loadState();
