const apiBaseInput = document.getElementById("apiBaseInput");
const authCard = document.getElementById("authCard");
const appShell = document.getElementById("appShell");
const logoutBtn = document.getElementById("logoutBtn");
const authMsg = document.getElementById("authMsg");

let token = localStorage.getItem("li_standalone_jwt") || "";
const defaultApi =
  (window.__LINKEDIN_API_URL__ || "").trim() ||
  localStorage.getItem("li_standalone_api") ||
  "http://localhost:8100";
apiBaseInput.value = defaultApi;
apiBaseInput.addEventListener("change", () => {
  localStorage.setItem("li_standalone_api", apiBaseInput.value.trim().replace(/\/+$/, ""));
});

async function api(path, opts = {}) {
  const base = apiBaseInput.value.trim().replace(/\/+$/, "");
  const headers = { ...(opts.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  const res = await fetch(`${base}${path}`, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function handleAuth(mode) {
  try {
    const email = document.getElementById("authEmail").value.trim();
    const password = document.getElementById("authPass").value;
    const data = await api(`/api/auth/${mode}`, {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    token = data.token;
    localStorage.setItem("li_standalone_jwt", token);
    await hydrate();
  } catch (err) {
    authMsg.textContent = err.message;
  }
}

document.getElementById("loginBtn").onclick = () => handleAuth("login");
document.getElementById("registerBtn").onclick = () => handleAuth("register");
logoutBtn.onclick = () => {
  token = "";
  localStorage.removeItem("li_standalone_jwt");
  authCard.classList.remove("hidden");
  appShell.classList.add("hidden");
  logoutBtn.classList.add("hidden");
};

document.querySelectorAll(".tab").forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const target = btn.getAttribute("data-tab");
    document.querySelectorAll("section[id^='tab-']").forEach((s) => s.classList.add("hidden"));
    document.getElementById(`tab-${target}`).classList.remove("hidden");
  };
});

document.getElementById("genPairingBtn").onclick = async () => {
  const res = await api("/api/pairing/create", { method: "POST" });
  document.getElementById("pairingCodeBox").textContent = res.pairingToken;
};

document.getElementById("saveScheduleBtn").onclick = async () => {
  await api("/api/schedules", {
    method: "POST",
    body: JSON.stringify({
      name: document.getElementById("schName").value.trim(),
      platform: document.getElementById("schPlatform").value,
      roleKeywords: document.getElementById("schRoles").value.split(",").map((s) => s.trim()).filter(Boolean),
      locations: document.getElementById("schLocs").value.split(",").map((s) => s.trim()).filter(Boolean),
      scheduleTimesIst: document.getElementById("schTimes").value.split(",").map((s) => s.trim()).filter(Boolean),
      dailyApplyLimit: Number(document.getElementById("schLimit").value || 15),
      mode: document.getElementById("schMode").value,
    }),
  });
  await hydrate();
};

document.getElementById("saveProfileBtn").onclick = async () => {
  await api("/api/profile", {
    method: "PUT",
    body: JSON.stringify({
      fullName: document.getElementById("profName").value.trim(),
      email: document.getElementById("profEmail").value.trim(),
      phone: document.getElementById("profPhone").value.trim(),
      currentCity: document.getElementById("profCity").value.trim(),
      linkedinUrl: document.getElementById("profLinkedin").value.trim(),
      githubUrl: document.getElementById("profGithub").value.trim(),
      college: document.getElementById("profCollege").value.trim(),
      graduationYear: Number(document.getElementById("profGradYear").value) || null,
      cgpa: document.getElementById("profCgpa").value.trim(),
      noticePeriodDays: Number(document.getElementById("profNotice").value || 0),
      skills: document.getElementById("profSkills").value.split(",").map((s) => s.trim()).filter(Boolean),
    }),
  });
  await hydrate();
};

document.getElementById("addResumeBtn").onclick = async () => {
  await api("/api/resumes", {
    method: "POST",
    body: JSON.stringify({
      roleLabel: document.getElementById("resRole").value.trim(),
      fileName: document.getElementById("resFile").value.trim(),
      keywords: document.getElementById("resKeywords").value.split(",").map((s) => s.trim()).filter(Boolean),
    }),
  });
  await hydrate();
};

document.getElementById("addAnswerBtn").onclick = async () => {
  await api("/api/answers", {
    method: "POST",
    body: JSON.stringify({
      questionPattern: document.getElementById("ansPattern").value.trim(),
      answerValue: document.getElementById("ansValue").value.trim(),
    }),
  });
  await hydrate();
};

async function hydrate() {
  if (!token) return;
  try {
    const me = await api("/api/auth/me");
    authCard.classList.add("hidden");
    appShell.classList.remove("hidden");
    logoutBtn.classList.remove("hidden");
    document.getElementById("userEmailLabel").textContent = me.email;
    const badge = document.getElementById("extStatusBadge");
    badge.textContent = me.extensionStatus;
    badge.className = me.extensionStatus === "CONNECTED" ? "badge ok" : "badge";

    const [{ profile }, { resumes }, { answers }, { schedules }, { jobs }, { applications }] =
      await Promise.all([
        api("/api/profile"),
        api("/api/resumes"),
        api("/api/answers"),
        api("/api/schedules"),
        api("/api/jobs"),
        api("/api/applications"),
      ]);

    if (profile) {
      document.getElementById("profName").value = profile.fullName || "";
      document.getElementById("profEmail").value = profile.email || "";
      document.getElementById("profPhone").value = profile.phone || "";
      document.getElementById("profCity").value = profile.currentCity || "";
      document.getElementById("profLinkedin").value = profile.linkedinUrl || "";
      document.getElementById("profGithub").value = profile.githubUrl || "";
      document.getElementById("profCollege").value = profile.college || "";
      document.getElementById("profGradYear").value = profile.graduationYear || "";
      document.getElementById("profCgpa").value = profile.cgpa || "";
      document.getElementById("profNotice").value = profile.noticePeriodDays ?? 0;
      document.getElementById("profSkills").value = (profile.skills || []).join(", ");
    }

    document.getElementById("schedulesList").innerHTML = schedules
      .map((s) => `<div style="padding:8px;border:1px solid #1f2937;border-radius:6px;margin-bottom:8px;">
        <strong>${s.name}</strong> <span class="badge">${s.platform || "LINKEDIN"}</span> <span class="badge">${s.mode}</span>
        <div class="muted">Roles: ${s.roleKeywords.join(", ")} | Times (IST): ${s.scheduleTimesIst.join(", ")} | Limit: ${s.dailyApplyLimit}/day</div>
      </div>`)
      .join("");

    document.getElementById("resumesList").innerHTML = resumes
      .map((r) => `<div class="muted">• <strong>${r.roleLabel}</strong> → ${r.fileName} (${r.keywords.join(", ")})</div>`)
      .join("");

    document.getElementById("answersList").innerHTML = answers
      .map((a) => `<div class="muted">• "${a.questionPattern}" → <strong>${a.answerValue}</strong></div>`)
      .join("");

    document.getElementById("jobsCount").textContent = String(jobs.length);
    document.getElementById("jobsTableWrap").innerHTML = jobs.length
      ? `<table><tr><th>Platform</th><th>Title</th><th>Company</th><th>Type</th><th>Score</th><th>Resume</th><th>Status</th></tr>
        ${jobs.map((j) => `<tr><td><span class="badge">${j.platform || "LINKEDIN"}</span></td><td><a href="${j.jobUrl}" target="_blank" style="color:#60a5fa">${j.title}</a></td><td>${j.company}</td><td>${j.applyType}</td><td>${j.matchScore}%</td><td>${j.matchedResumeName || "-"}</td><td>${j.status}</td></tr>`).join("")}
      </table>`
      : `<div class="muted">No jobs discovered yet.</div>`;

    document.getElementById("appsCount").textContent = String(applications.length);
    document.getElementById("appsTableWrap").innerHTML = applications.length
      ? `<table><tr><th>Platform</th><th>Title</th><th>Company</th><th>Resume</th><th>Status</th><th>Time</th></tr>
        ${applications.map((a) => `<tr><td><span class="badge">${a.platform || "LINKEDIN"}</span></td><td>${a.title}</td><td>${a.company}</td><td>${a.resumeName || "-"}</td><td>${a.status}</td><td>${a.appliedAt}</td></tr>`).join("")}
      </table>`
      : `<div class="muted">No applications recorded yet.</div>`;
  } catch {
    token = "";
    localStorage.removeItem("li_standalone_jwt");
  }
}

hydrate();
