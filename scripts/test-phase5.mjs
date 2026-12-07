import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { buildAuthVaultApp } from "../services/auth-vault/dist/app.js";
import { buildCopilotApp } from "../services/apply-copilot-runner/dist/app.js";
import { buildGatewayApp } from "../gateway/dist/app.js";
import { GATEWAY_CONFIG } from "../gateway/dist/config.js";

test("Phase 5: Apply Copilot Runner (LinkedIn & Unstop) via API Gateway", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cadence-p5-"));
  const authFile = path.join(tempDir, "vault.json");
  const copilotFile = path.join(tempDir, "copilot.json");

  const authApp = buildAuthVaultApp(authFile);
  const copilotApp = buildCopilotApp(copilotFile);
  await authApp.listen({ port: 0, host: "127.0.0.1" });
  await copilotApp.listen({ port: 0, host: "127.0.0.1" });

  GATEWAY_CONFIG.services.authVault = `http://127.0.0.1:${authApp.server.address().port}`;
  GATEWAY_CONFIG.services.copilot = `http://127.0.0.1:${copilotApp.server.address().port}`;

  const gwApp = buildGatewayApp();
  await gwApp.listen({ port: 0, host: "127.0.0.1" });
  const gwBase = `http://127.0.0.1:${gwApp.server.address().port}`;

  t.after(async () => {
    await gwApp.close();
    await copilotApp.close();
    await authApp.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  // 1. Login
  const loginRes = await fetch(`${gwBase}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "om.maurya@cadence.dev",
      password: "cadence123",
    }),
  });
  assert.equal(loginRes.status, 200);
  const { accessToken } = await loginRes.json();

  // 2. Fetch Copilot queue
  const listRes = await fetch(`${gwBase}/api/v1/copilot/applications`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  assert.equal(listRes.status, 200);
  const { applications } = await listRes.json();
  assert.ok(applications.length >= 4);
  const paused = applications.find((a) => a.status === "paused-captcha");
  assert.ok(paused);

  // 3. Resume CAPTCHA-paused application after manual check
  const resumeRes = await fetch(
    `${gwBase}/api/v1/copilot/applications/${paused.id}/resume`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}` },
    }
  );
  assert.equal(resumeRes.status, 200);
  const resumeData = await resumeRes.json();
  assert.equal(resumeData.application.status, "submitted");

  // 4. Run queued batch
  const batchRes = await fetch(`${gwBase}/api/v1/copilot/run-batch`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ limit: 2 }),
  });
  assert.equal(batchRes.status, 200);
  const batchData = await batchRes.json();
  assert.ok(batchData.submittedCount >= 1);

  // 5. Health check reports apply-copilot-runner healthy
  const healthRes = await fetch(`${gwBase}/api/v1/gateway/health`);
  assert.equal(healthRes.status, 200);
  const healthData = await healthRes.json();
  const copSvc = healthData.services.find((s) => s.id === "svc-cop");
  assert.equal(copSvc.status, "healthy");
});
