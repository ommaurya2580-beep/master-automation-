import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { buildAuthVaultApp } from "../services/auth-vault/dist/app.js";
import { buildGitHubMaintainerApp } from "../services/github-maintainer/dist/app.js";
import { GITHUB_CONFIG } from "../services/github-maintainer/dist/config.js";
import { buildSlmRouterApp } from "../services/ai-slm-router/dist/app.js";
import { buildJobsMailerApp } from "../services/jobs-resume-mailer/dist/app.js";
import { buildCopilotApp } from "../services/apply-copilot-runner/dist/app.js";
import { buildGatewayApp } from "../gateway/dist/app.js";
import { GATEWAY_CONFIG } from "../gateway/dist/config.js";

test("Phase 6: Multi-User Isolation + Extension Pairing + Daily Cron", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cadence-p6-"));
  const authApp = buildAuthVaultApp(path.join(tempDir, "vault.json"));
  const slmApp = buildSlmRouterApp();
  const ghApp = buildGitHubMaintainerApp(path.join(tempDir, "repos.json"));
  const jobsApp = buildJobsMailerApp(path.join(tempDir, "jobs"));
  const copilotApp = buildCopilotApp(path.join(tempDir, "copilot.json"));

  await Promise.all([
    authApp.listen({ port: 0, host: "127.0.0.1" }),
    slmApp.listen({ port: 0, host: "127.0.0.1" }),
    ghApp.listen({ port: 0, host: "127.0.0.1" }),
    jobsApp.listen({ port: 0, host: "127.0.0.1" }),
    copilotApp.listen({ port: 0, host: "127.0.0.1" }),
  ]);

  GATEWAY_CONFIG.services.authVault = `http://127.0.0.1:${authApp.server.address().port}`;
  GATEWAY_CONFIG.services.github = `http://127.0.0.1:${ghApp.server.address().port}`;
  GITHUB_CONFIG.slmRouterUrl = `http://127.0.0.1:${slmApp.server.address().port}`;
  GATEWAY_CONFIG.services.slm = GITHUB_CONFIG.slmRouterUrl;
  GATEWAY_CONFIG.services.jobsMail = `http://127.0.0.1:${jobsApp.server.address().port}`;
  GATEWAY_CONFIG.services.copilot = `http://127.0.0.1:${copilotApp.server.address().port}`;

  const gwApp = buildGatewayApp();
  await gwApp.listen({ port: 0, host: "127.0.0.1" });
  const gwBase = `http://127.0.0.1:${gwApp.server.address().port}`;

  t.after(async () => {
    await gwApp.close();
    await copilotApp.close();
    await jobsApp.close();
    await ghApp.close();
    await slmApp.close();
    await authApp.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  // 1. Register two separate users
  const regAlice = await fetch(`${gwBase}/api/v1/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "alice@example.com",
      password: "password123",
      name: "Alice",
    }),
  });
  const aliceAuth = await regAlice.json();
  const aliceToken = aliceAuth.accessToken;

  // 1b. Security check: direct x-user-id spoofing across all services without internal secret must fail (401)
  const authBase = GATEWAY_CONFIG.services.authVault;
  const spoofRes = await fetch(`${authBase}/vault/credentials`, {
    headers: { "x-user-id": aliceAuth.user.id },
  });
  assert.equal(spoofRes.status, 401);

  const spoofGh = await fetch(`${GATEWAY_CONFIG.services.github}/repos`, {
    headers: { "x-user-id": aliceAuth.user.id },
  });
  assert.equal(spoofGh.status, 401);

  const spoofJobs = await fetch(`${GATEWAY_CONFIG.services.jobsMail}/roles`, {
    headers: { "x-user-id": aliceAuth.user.id },
  });
  assert.equal(spoofJobs.status, 401);

  const spoofCop = await fetch(`${GATEWAY_CONFIG.services.copilot}/applications`, {
    headers: { "x-user-id": aliceAuth.user.id },
  });
  assert.equal(spoofCop.status, 401);

  // 1b-2. Security check: unsigned/forged OAuth state must be rejected (400)
  process.env.GITHUB_CLIENT_ID = "test_gh_id";
  process.env.GITHUB_CLIENT_SECRET = "test_gh_secret";
  process.env.GOOGLE_CLIENT_ID = "test_google_id";
  process.env.GOOGLE_CLIENT_SECRET = "test_google_secret";
  const forgedState = Buffer.from(
    JSON.stringify({ userId: aliceAuth.user.id })
  ).toString("base64url");
  const badGhOauth = await fetch(
    `${gwBase}/api/v1/github/oauth/callback?code=fake&state=${forgedState}`
  );
  assert.equal(badGhOauth.status, 400);
  const badMailOauth = await fetch(
    `${gwBase}/api/v1/mail/oauth/callback?code=fake&state=${forgedState}`
  );
  assert.equal(badMailOauth.status, 400);
  delete process.env.GITHUB_CLIENT_ID;
  delete process.env.GITHUB_CLIENT_SECRET;
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;

  // 1c. Auth verify + refresh token via gateway must succeed
  const verifyRes = await fetch(`${gwBase}/api/v1/auth/verify`, {
    headers: { authorization: `Bearer ${aliceToken}` },
  });
  assert.equal(verifyRes.status, 200);
  const verifyJson = await verifyRes.json();
  assert.equal(verifyJson.valid, true);
  assert.equal(verifyJson.user.id, aliceAuth.user.id);

  const refreshRes = await fetch(`${gwBase}/api/v1/auth/refresh`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ refreshToken: aliceAuth.refreshToken }),
  });
  assert.equal(refreshRes.status, 200);
  const refreshJson = await refreshRes.json();
  assert.ok(typeof refreshJson.accessToken === "string" && refreshJson.accessToken.length > 20);

  const regBob = await fetch(`${gwBase}/api/v1/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "bob@example.com",
      password: "password123",
      name: "Bob",
    }),
  });
  const bobToken = (await regBob.json()).accessToken;

  // 2. Alice adds a private repo; Bob must NOT see Alice's newly added repo
  const addAliceRepo = await fetch(`${gwBase}/api/v1/github/repos`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${aliceToken}`,
    },
    body: JSON.stringify({
      fullName: "alice/secret-saas-repo",
      category: "react",
      branch: "main",
      commitPolicy: "pr-review",
    }),
  });
  assert.equal(addAliceRepo.status, 201);

  const dupAliceRepo = await fetch(`${gwBase}/api/v1/github/repos`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${aliceToken}`,
    },
    body: JSON.stringify({ fullName: "alice/secret-saas-repo", category: "react" }),
  });
  assert.equal(dupAliceRepo.status, 409);

  const badSlugRepo = await fetch(`${gwBase}/api/v1/github/repos`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${aliceToken}`,
    },
    body: JSON.stringify({ fullName: "alice/../evil", category: "react" }),
  });
  assert.equal(badSlugRepo.status, 400);

  const bobReposRes = await fetch(`${gwBase}/api/v1/github/repos`, {
    headers: { authorization: `Bearer ${bobToken}` },
  });
  const bobRepos = (await bobReposRes.json()).repos;
  assert.ok(!bobRepos.some((r) => r.fullName === "alice/secret-saas-repo"));

  // 2b. Bulk update Alice's repos (readme-only + multiple daily times), verify Bob unaffected, and scan README.md
  const bulkAliceRes = await fetch(`${gwBase}/api/v1/github/repos/bulk-update`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${aliceToken}`,
    },
    body: JSON.stringify({
      maintenanceMode: "readme-only",
      commitPolicy: "direct-commit",
      scheduleTimes: ["09:00", "21:30"],
      customPrompt: "Production project: do NOT break runtime behavior",
      minCommitsPerRun: 2,
      maxCommitsPerRun: 3,
    }),
  });
  assert.equal(bulkAliceRes.status, 200);
  const bulkAliceJson = await bulkAliceRes.json();
  const aliceSecret = bulkAliceJson.repos.find((r) => r.fullName === "alice/secret-saas-repo");
  assert.equal(aliceSecret.maintenanceMode, "readme-only");
  assert.equal(aliceSecret.commitPolicy, "direct-commit");
  assert.equal(aliceSecret.minCommitsPerRun, 2);
  assert.equal(aliceSecret.maxCommitsPerRun, 3);
  assert.equal(
    aliceSecret.customPrompt,
    "Production project: do NOT break runtime behavior"
  );
  assert.deepEqual(aliceSecret.scheduleTimes, ["09:00", "21:30"]);

  const scanReadmeRes = await fetch(`${gwBase}/api/v1/github/repos/scan`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${aliceToken}`,
    },
    body: JSON.stringify({ repoId: aliceSecret.id }),
  });
  assert.equal(scanReadmeRes.status, 200);
  const scanReadmeJson = await scanReadmeRes.json();
  assert.equal(scanReadmeJson.scannedCount, 1);
  const scannedAliceRepo = scanReadmeJson.repos.find((r) => r.id === aliceSecret.id);
  assert.equal(scannedAliceRepo.latestPatch.filePath, "README.md");
  assert.ok(scannedAliceRepo.latestPatch.patchedContent.includes("cadence-audit:start"));
  assert.ok(
    scannedAliceRepo.latestPatch.patchedContent.includes(
      "Production project: do NOT break runtime behavior"
    )
  );

  const bobReposAfterBulkRes = await fetch(`${gwBase}/api/v1/github/repos`, {
    headers: { authorization: `Bearer ${bobToken}` },
  });
  const bobReposAfterBulk = (await bobReposAfterBulkRes.json()).repos;
  assert.ok(bobReposAfterBulk.every((r) => r.maintenanceMode !== "readme-only" || bobRepos.some((orig) => orig.id === r.id && orig.maintenanceMode === "readme-only")));

  // 2c. Delete repo authorization & persistence
  const bobDeleteAliceRepo = await fetch(
    `${gwBase}/api/v1/github/repos/${encodeURIComponent(aliceSecret.id)}`,
    {
      method: "DELETE",
      headers: { authorization: `Bearer ${bobToken}` },
    }
  );
  assert.equal(bobDeleteAliceRepo.status, 404);

  const aliceDeleteOwnRepo = await fetch(
    `${gwBase}/api/v1/github/repos/${encodeURIComponent(aliceSecret.id)}`,
    {
      method: "DELETE",
      headers: { authorization: `Bearer ${aliceToken}` },
    }
  );
  assert.equal(aliceDeleteOwnRepo.status, 200);
  const aliceReposAfterDelRes = await fetch(`${gwBase}/api/v1/github/repos`, {
    headers: { authorization: `Bearer ${aliceToken}` },
  });
  const aliceReposAfterDel = (await aliceReposAfterDelRes.json()).repos;
  assert.ok(!aliceReposAfterDel.some((r) => r.id === aliceSecret.id));

  // 3. Alice generates Chrome Extension Pairing Token & Extension syncs queue
  const pairRes = await fetch(`${gwBase}/api/v1/copilot/pair-token`, {
    method: "POST",
    headers: { authorization: `Bearer ${aliceToken}` },
  });
  assert.equal(pairRes.status, 200);
  const { pairingToken } = await pairRes.json();
  assert.ok(pairingToken.startsWith("cad_pair_"));

  const extQueueRes = await fetch(`${gwBase}/api/v1/copilot/extension/queue`, {
    headers: { "x-pairing-token": pairingToken },
  });
  assert.equal(extQueueRes.status, 200);
  const extData = await extQueueRes.json();
  assert.ok(Array.isArray(extData.queued));

  // 4. Daily Cron endpoint blocks missing secret and runs with CRON_SECRET
  const badCron = await fetch(`${gwBase}/api/v1/cron/daily`, {
    method: "POST",
  });
  assert.equal(badCron.status, 401);

  const okCron = await fetch(`${gwBase}/api/v1/cron/daily`, {
    method: "POST",
    headers: { authorization: `Bearer ${GATEWAY_CONFIG.cronSecret}` },
  });
  assert.equal(okCron.status, 200);
  const cronJson = await okCron.json();
  assert.equal(cronJson.ok, true);
  assert.ok(cronJson.processedUsers >= 1);

  // 5. Option B: .jsx / .cpp inline-comments analysis + /api/v1/cron/tick + isolated /repos/runs
  const jsxSample = "export function App() {\n  return <div>Hello Cadence</div>;\n}\n";
  const slmJsxRes = await fetch(`${gwBase}/api/v1/slm/analyze-code`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${aliceToken}`,
    },
    body: JSON.stringify({
      filePath: "client/src/App.jsx",
      category: "react",
      content: jsxSample,
      maintenanceMode: "inline-comments",
    }),
  });
  assert.equal(slmJsxRes.status, 200);
  const slmJsxData = await slmJsxRes.json();
  assert.notEqual(slmJsxData.patchedContent, jsxSample);
  assert.ok(slmJsxData.patchedContent.includes("//"));

  const cppSample = "#include <iostream>\nint bs(int arr[], int low, int high, int target) {\n  int mid = (low + high) / 2;\n  if (arr[mid] == target) return mid;\n  return -1;\n}\n";
  const slmCppOverflowRes = await fetch(`${gwBase}/api/v1/slm/analyze-code`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${aliceToken}`,
    },
    body: JSON.stringify({
      filePath: "binary_search.cpp",
      category: "leetcode",
      content: cppSample,
      maintenanceMode: "replace-fix",
    }),
  });
  assert.equal(slmCppOverflowRes.status, 200);
  const slmCppOverflowData = await slmCppOverflowRes.json();
  assert.ok(slmCppOverflowData.patchedContent.includes("low + (high - low) / 2"));
  assert.ok(slmCppOverflowData.patchedContent.includes("arr[mid] == target"));
  assert.ok(!slmCppOverflowData.patchedContent.includes("==="));

  const slmCppRes = await fetch(`${gwBase}/api/v1/slm/analyze-code`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${aliceToken}`,
    },
    body: JSON.stringify({
      filePath: "bubble_sort.cpp",
      category: "leetcode",
      content: "// [Cadence Verified] fullstack check\n" + cppSample,
      maintenanceMode: "inline-comments",
    }),
  });
  assert.equal(slmCppRes.status, 200);
  const slmCppData = await slmCppRes.json();
  assert.notEqual(slmCppData.patchedContent, cppSample);
  assert.ok(slmCppData.patchedContent.includes("// [Cadence Suggestion]"));
  assert.ok(!slmCppData.patchedContent.includes("[Cadence Verified]"));

  const slmCppSecondRes = await fetch(`${gwBase}/api/v1/slm/analyze-code`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${aliceToken}`,
    },
    body: JSON.stringify({
      filePath: "bubble_sort.cpp",
      category: "leetcode",
      content: slmCppData.patchedContent,
      maintenanceMode: "inline-comments",
    }),
  });
  assert.equal(slmCppSecondRes.status, 200);
  const slmCppSecondData = await slmCppSecondRes.json();
  assert.equal(
    (slmCppSecondData.patchedContent.match(/\[Cadence Suggestion\]/g) || []).length,
    1
  );

  const badTick = await fetch(`${gwBase}/api/v1/cron/tick`, { method: "POST" });
  assert.equal(badTick.status, 401);

  const aliceRemainingRepo = aliceReposAfterDel[0];
  assert.ok(aliceRemainingRepo);
  const nowUtcHHMM = new Date().toISOString().slice(11, 16);
  const patchAliceDue = await fetch(
    `${gwBase}/api/v1/github/repos/${encodeURIComponent(aliceRemainingRepo.id)}`,
    {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        enabled: true,
        maintenanceMode: "inline-comments",
        scheduleTimes: [nowUtcHHMM],
        scheduleTzOffset: 0,
      }),
    }
  );
  assert.equal(patchAliceDue.status, 200);

  const okTick = await fetch(`${gwBase}/api/v1/cron/tick`, {
    method: "POST",
    headers: { authorization: `Bearer ${GATEWAY_CONFIG.cronSecret}` },
  });
  assert.equal(okTick.status, 200);
  const tickJson = await okTick.json();
  assert.equal(tickJson.ok, true);
  assert.ok(tickJson.dueCount >= 1);

  const dedupTick = await fetch(`${gwBase}/api/v1/cron/tick`, {
    method: "POST",
    headers: { authorization: `Bearer ${GATEWAY_CONFIG.cronSecret}` },
  });
  assert.equal(dedupTick.status, 200);
  const dedupTickJson = await dedupTick.json();
  assert.equal(dedupTickJson.dueCount, 0);

  const formTick = await fetch(`${gwBase}/api/v1/cron/tick`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Bearer ${GATEWAY_CONFIG.cronSecret}`,
    },
    body: "",
  });
  assert.equal(formTick.status, 200);

  const getTick = await fetch(`${gwBase}/api/v1/cron/tick`, {
    method: "GET",
    headers: { authorization: `Bearer ${GATEWAY_CONFIG.cronSecret}` },
  });
  assert.equal(getTick.status, 200);

  const aliceRunsRes = await fetch(`${gwBase}/api/v1/github/repos/runs`, {
    headers: { authorization: `Bearer ${aliceToken}` },
  });
  assert.equal(aliceRunsRes.status, 200);
  const aliceRuns = (await aliceRunsRes.json()).runs;
  assert.ok(
    aliceRuns.some(
      (run) =>
        run.repoId === aliceRemainingRepo.id && run.triggerSource === "scheduled-cron"
    )
  );

  const bobRunsRes = await fetch(`${gwBase}/api/v1/github/repos/runs`, {
    headers: { authorization: `Bearer ${bobToken}` },
  });
  assert.equal(bobRunsRes.status, 200);
  const bobRuns = (await bobRunsRes.json()).runs;
  assert.ok(bobRuns.every((run) => run.repoId !== aliceRemainingRepo.id));
});
