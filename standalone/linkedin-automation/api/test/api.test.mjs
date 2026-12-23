import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StandaloneLinkedInStore } from "../dist/store.js";
import { buildLinkedInApp, matchDueSlot, normalizeScheduleTime } from "../dist/app.js";

test("Standalone LinkedIn Automation API: auth, pairing, deduplication, resume matching, fill-plan, and apply report", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "li-auto-test-"));
  const store = new StandaloneLinkedInStore({
    databaseUrl: "",
    dataFilePath: path.join(tmpDir, "store.json"),
  });
  await store.init();
  const app = await buildLinkedInApp(store);

  try {
    // 1. Health
    const health = await app.inject({ method: "GET", url: "/health" });
    assert.equal(health.statusCode, 200);
    assert.equal(health.json().isolated, true);

    // 2. Register
    const reg = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { email: "om@example.com", password: "password123", name: "Om Maurya" },
    });
    assert.equal(reg.statusCode, 201);
    const jwt = reg.json().token;
    assert.ok(jwt);

    // 3. Pairing token
    const pairCreate = await app.inject({
      method: "POST",
      url: "/api/pairing/create",
      headers: { authorization: `Bearer ${jwt}` },
    });
    assert.equal(pairCreate.statusCode, 200);
    const pairingToken = pairCreate.json().pairingToken;
    assert.ok(pairingToken.startsWith("li_pair_"));

    const pairVerify = await app.inject({
      method: "POST",
      url: "/api/pairing/verify",
      headers: { "x-pairing-token": pairingToken },
    });
    assert.equal(pairVerify.statusCode, 200);
    assert.equal(pairVerify.json().connected, true);

    // 4. Profile, Resumes, Answer Memory
    await app.inject({
      method: "PUT",
      url: "/api/profile",
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        fullName: "Om Maurya",
        email: "om@example.com",
        phone: "9876543210",
        currentCity: "Noida",
        skills: ["Node.js", "TypeScript", "PostgreSQL", "Python", "PyTorch"],
        noticePeriodDays: 0,
      },
    });

    await app.inject({
      method: "POST",
      url: "/api/resumes",
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        roleLabel: "Backend Developer Intern",
        fileName: "Backend_Resume.pdf",
        keywords: ["Node.js", "TypeScript", "PostgreSQL", "Fastify"],
        isDefault: true,
      },
    });

    await app.inject({
      method: "POST",
      url: "/api/resumes",
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        roleLabel: "AI ML Intern",
        fileName: "AIML_Resume.pdf",
        keywords: ["Python", "PyTorch", "Machine Learning"],
      },
    });

    await app.inject({
      method: "POST",
      url: "/api/answers",
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        questionPattern: "commuting to Noida",
        answerValue: "Yes",
      },
    });

    // 5. Schedule (BOTH LinkedIn + Unstop)
    const sch = await app.inject({
      method: "POST",
      url: "/api/schedules",
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        name: "Backend & AI Internships",
        platform: "BOTH",
        roleKeywords: ["Backend Developer Intern", "AI Intern"],
        locations: ["Noida", "Remote"],
        dailyApplyLimit: 10,
        mode: "ASSISTED",
      },
    });
    assert.equal(sch.statusCode, 201);
    assert.equal(sch.json().schedule.platform, "BOTH");
    const scheduleId = sch.json().schedule.id;

    // 6. Job Ingest + Deduplication + Role-Resume Selection
    const ingest = await app.inject({
      method: "POST",
      url: "/api/jobs/ingest",
      headers: { "x-pairing-token": pairingToken },
      payload: {
        scheduleId,
        jobs: [
          {
            linkedinJobId: "400111222",
            title: "Backend Developer Intern",
            company: "Acme Tech",
            location: "Noida",
            applyType: "EASY_APPLY",
            jobUrl: "https://www.linkedin.com/jobs/view/400111222/",
            description: "Looking for Node.js, TypeScript and PostgreSQL intern.",
          },
          {
            linkedinJobId: "400111222",
            title: "Backend Developer Intern",
            company: "Acme Tech",
            location: "Noida",
            applyType: "EASY_APPLY",
            jobUrl: "https://www.linkedin.com/jobs/view/400111222/",
          },
          {
            linkedinJobId: "400333444",
            title: "AI ML Intern",
            company: "Neural Labs",
            location: "Remote",
            applyType: "EXTERNAL",
            jobUrl: "https://www.linkedin.com/jobs/view/400333444/",
            description: "Python and PyTorch machine learning internship.",
          },
          {
            linkedinJobId: "998877",
            platform: "UNSTOP",
            title: "Backend Developer Intern",
            company: "Unstop Startup",
            location: "India",
            applyType: "EASY_APPLY",
            jobUrl: "https://unstop.com/internships/backend-developer-intern-998877",
            description: "Node.js TypeScript internship on Unstop.",
          },
        ],
      },
    });
    assert.equal(ingest.statusCode, 200);
    assert.equal(ingest.json().insertedCount, 3);
    assert.equal(ingest.json().duplicateCount, 1);

    const backendJob = ingest.json().jobs.find((j) => j.linkedinJobId === "400111222");
    const aiJob = ingest.json().jobs.find((j) => j.linkedinJobId === "400333444");
    const unstopJob = ingest.json().jobs.find((j) => j.linkedinJobId === "unstop_998877");
    assert.equal(backendJob.matchedResumeName, "Backend_Resume.pdf");
    assert.equal(aiJob.matchedResumeName, "AIML_Resume.pdf");
    assert.equal(unstopJob.platform, "UNSTOP");
    assert.equal(unstopJob.matchedResumeName, "Backend_Resume.pdf");

    // 7. Fill-plan (zero hallucination on unknown fields)
    const fill = await app.inject({
      method: "POST",
      url: "/api/extension/fill-plan",
      headers: { "x-pairing-token": pairingToken },
      payload: {
        jobId: backendJob.id,
        fields: [
          { key: "email", label: "Email address", type: "text", required: true },
          { key: "commute", label: "Are you comfortable commuting to Noida?", type: "radio", required: true },
          { key: "stipend", label: "Expected monthly stipend in INR?", type: "number", required: true },
        ],
      },
    });
    assert.equal(fill.statusCode, 200);
    assert.equal(fill.json().filled.email, "om@example.com");
    assert.equal(fill.json().filled.commute, "Yes");
    assert.deepEqual(fill.json().missing, ["Expected monthly stipend in INR?"]);
    assert.equal(fill.json().readyToSubmit, false);

    // 8. Report Applied & check quota
    const rep = await app.inject({
      method: "POST",
      url: "/api/extension/report",
      headers: { "x-pairing-token": pairingToken },
      payload: {
        jobId: backendJob.id,
        status: "APPLIED",
        filledAnswers: { email: "om@example.com", commute: "Yes" },
      },
    });
    assert.equal(rep.statusCode, 200);
    assert.equal(rep.json().ok, true);

    const due = await app.inject({
      method: "GET",
      url: "/api/extension/due-tasks?force=1",
      headers: { "x-pairing-token": pairingToken },
    });
    assert.equal(due.statusCode, 200);
    assert.equal(due.json().todayApplied, 1);
    assert.equal(due.json().remainingQuota, 9);

    // 9. Patch schedule pause/resume + IST slot normalization
    assert.equal(normalizeScheduleTime("0:15"), "00:15");
    const patched = await app.inject({
      method: "PATCH",
      url: `/api/schedules/${scheduleId}`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { enabled: false, mode: "PAUSED", scheduleTimesIst: ["00:15", "18:00"] },
    });
    assert.equal(patched.statusCode, 200);
    assert.equal(patched.json().schedule.enabled, false);
    assert.deepEqual(patched.json().schedule.scheduleTimesIst, ["00:15", "18:00"]);
    assert.equal(matchDueSlot(patched.json().schedule, "2026-12-23 00:16", 16), null);

    const resumed = await app.inject({
      method: "PATCH",
      url: `/api/schedules/${scheduleId}`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { enabled: true, mode: "ASSISTED" },
    });
    assert.equal(resumed.statusCode, 200);
    assert.equal(
      matchDueSlot(resumed.json().schedule, "2026-12-23 00:16", 16),
      "2026-12-23 00:15"
    );

    // 10. Sync-vault + strict relevance filter blocks Business Development / Senior & company+title dup
    const ingestFiltered = await app.inject({
      method: "POST",
      url: "/api/jobs/ingest",
      headers: { "x-pairing-token": pairingToken },
      payload: {
        scheduleId,
        jobs: [
          {
            linkedinJobId: "unstop_999111",
            platform: "UNSTOP",
            title: "Business Development Internship",
            company: "Solvrex Private Limited",
            jobUrl: "https://unstop.com/internships/bd-999111",
          },
          {
            linkedinJobId: "unstop_999222",
            platform: "UNSTOP",
            title: "Senior Staff Backend Architect",
            company: "BigCorp",
            jobUrl: "https://unstop.com/internships/sr-999222",
          },
          {
            linkedinJobId: "998878",
            platform: "UNSTOP",
            title: "Backend Developer Intern",
            company: "Unstop Startup",
            jobUrl: "https://unstop.com/internships/backend-developer-intern-998878",
            description: "Node.js TypeScript internship",
          },
          {
            linkedinJobId: "998899",
            platform: "UNSTOP",
            title: "Web Development Intern",
            company: "Expired Co",
            jobUrl: "https://unstop.com/internships/web-998899",
            closesAt: "2020-01-01T00:00:00Z",
          },
        ],
      },
    });
    assert.equal(ingestFiltered.statusCode, 200);
    assert.equal(ingestFiltered.json().insertedCount, 0);

    const syncRes = await app.inject({
      method: "POST",
      url: "/api/sync-vault",
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        profile: {
          fullName: "Om Maurya",
          degree: "B.Tech/BE",
          branch: "Computer Science and Engineering",
          graduationYear: 2027,
          college: "AKTU University",
          skills: ["Node.js", "TypeScript", "React"],
        },
        resumes: [
          { roleLabel: "Backend Developer Intern", fileName: "OM_MAURYA_RESUME_.pdf", keywords: ["Node.js", "TypeScript"] },
        ],
        roleKeywords: ["Backend Developer Intern"],
      },
    });
    assert.equal(syncRes.statusCode, 200);
    assert.equal(syncRes.json().resumesCount, 1);

    // 11. Unstop custom fields map cleanly from extracted resume profile
    const unstopFill = await app.inject({
      method: "POST",
      url: "/api/extension/fill-plan",
      headers: { "x-pairing-token": pairingToken },
      payload: {
        jobId: backendJob.id,
        fields: [
          { key: "spec", label: "Course Specialization", type: "select", required: true },
          { key: "grad", label: "Graduating Year", type: "radio", required: true },
          { key: "dur", label: "Course Duration", type: "radio", required: true },
          { key: "inst", label: "Institute Name", type: "text", required: true },
        ],
      },
    });
    assert.equal(unstopFill.statusCode, 200);
    assert.equal(unstopFill.json().readyToSubmit, true);
    assert.equal(unstopFill.json().filled.spec, "Computer Science and Engineering");
    assert.equal(unstopFill.json().filled.grad, "2027");
    assert.equal(unstopFill.json().filled.dur, "4 Years");
    assert.equal(unstopFill.json().filled.inst, "AKTU University");
  } finally {
    await app.close();
    await store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
