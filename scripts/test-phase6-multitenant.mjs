import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { buildAuthVaultApp } from "../services/auth-vault/dist/app.js";
import { buildGitHubMaintainerApp } from "../services/github-maintainer/dist/app.js";
import { buildJobsMailerApp } from "../services/jobs-resume-mailer/dist/app.js";
import { buildCopilotApp } from "../services/apply-copilot-runner/dist/app.js";
import { buildGatewayApp } from "../gateway/dist/app.js";
import { GATEWAY_CONFIG } from "../gateway/dist/config.js";

test("Phase 6: Multi-User Isolation + Extension Pairing + Daily Cron", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cadence-p6-"));
  const authApp = buildAuthVaultApp(path.join(tempDir, "vault.json"));
  const ghApp = buildGitHubMaintainerApp(path.join(tempDir, "repos.json"));
  const jobsApp = buildJobsMailerApp(path.join(tempDir, "jobs"));
  const copilotApp = buildCopilotApp(path.join(tempDir, "copilot.json"));

  await Promise.all([
    authApp.listen({ port: 0, host: "127.0.0.1" }),
    ghApp.listen({ port: 0, host: "127.0.0.1" }),
    jobsApp.listen({ port: 0, host: "127.0.0.1" }),
    copilotApp.listen({ port: 0, host: "127.0.0.1" }),
  ]);

  GATEWAY_CONFIG.services.authVault = `http://127.0.0.1:${authApp.server.address().port}`;
  GATEWAY_CONFIG.services.github = `http://127.0.0.1:${ghApp.server.address().port}`;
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
  const aliceToken = (await regAlice.json()).accessToken;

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

  const bobReposRes = await fetch(`${gwBase}/api/v1/github/repos`, {
    headers: { authorization: `Bearer ${bobToken}` },
  });
  const bobRepos = (await bobReposRes.json()).repos;
  assert.ok(!bobRepos.some((r) => r.fullName === "alice/secret-saas-repo"));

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
});
