import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { buildAuthVaultApp } from "../services/auth-vault/dist/app.js";
import { buildGatewayApp } from "../gateway/dist/app.js";
import { AUTH_CONFIG } from "../services/auth-vault/dist/config.js";

test("Phase 2: API Gateway + Auth JWT + AES-256 Vault End-to-End", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cadence-p2-"));
  const dataFile = path.join(tempDir, "vault.json");

  const authApp = buildAuthVaultApp(dataFile);
  await authApp.listen({ port: 0, host: "127.0.0.1" });
  const authAddr = authApp.server.address();
  const authPort = typeof authAddr === "object" && authAddr ? authAddr.port : 8001;

  // Point gateway config dynamically to ephemeral test auth-vault port
  const { GATEWAY_CONFIG } = await import("../gateway/dist/config.js");
  GATEWAY_CONFIG.services.authVault = `http://127.0.0.1:${authPort}`;

  const gwApp = buildGatewayApp();
  await gwApp.listen({ port: 0, host: "127.0.0.1" });
  const gwAddr = gwApp.server.address();
  const gwPort = typeof gwAddr === "object" && gwAddr ? gwAddr.port : 8000;
  const gwBase = `http://127.0.0.1:${gwPort}`;

  t.after(async () => {
    await gwApp.close();
    await authApp.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  // 1. Gateway rejects unauthenticated vault access
  const unauthRes = await fetch(`${gwBase}/api/v1/vault/credentials`);
  assert.equal(unauthRes.status, 401);

  // 2. Register a fresh user through Gateway -> Auth-Vault
  const regRes = await fetch(`${gwBase}/api/v1/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "tester@cadence.dev",
      password: "secure_password_123",
      name: "Test Engineer",
    }),
  });
  assert.equal(regRes.status, 201);
  const regBody = await regRes.json();
  assert.ok(regBody.accessToken);
  assert.ok(regBody.refreshToken);
  assert.equal(regBody.user.email, "tester@cadence.dev");

  // 3. Login with seeded demo user
  const loginRes = await fetch(`${gwBase}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "om.maurya@cadence.dev",
      password: "cadence123",
    }),
  });
  assert.equal(loginRes.status, 200);
  const loginBody = await loginRes.json();
  const token = loginBody.accessToken;

  // 4. Verify JWT via Gateway
  const verifyRes = await fetch(`${gwBase}/api/v1/auth/verify`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(verifyRes.status, 200);
  const verifyBody = await verifyRes.json();
  assert.equal(verifyBody.valid, true);
  assert.equal(verifyBody.claims.email, "om.maurya@cadence.dev");

  // 5. Store GitHub PAT in AES-256-GCM Encrypted Vault
  const secretToken = "ghp_superSecretLiveToken998877";
  const saveCredRes = await fetch(`${gwBase}/api/v1/vault/credentials`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      id: "cred-gh",
      provider: "GitHub OAuth / PAT",
      label: "github.com/om-maurya",
      secret: secretToken,
      scopes: ["repo", "workflow"],
    }),
  });
  assert.equal(saveCredRes.status, 200);
  const saveCredBody = await saveCredRes.json();
  assert.equal(saveCredBody.credential.connected, true);
  assert.ok(!JSON.stringify(saveCredBody).includes(secretToken));

  // Verify raw disk file does NOT store plaintext secret
  const rawVaultDisk = fs.readFileSync(dataFile, "utf8");
  assert.ok(!rawVaultDisk.includes(secretToken));

  // 6. Internal mesh decrypt returns exact original secret when authorized
  const decryptRes = await fetch(
    `http://127.0.0.1:${authPort}/vault/internal/decrypt`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-internal-secret": AUTH_CONFIG.internalSecret,
      },
      body: JSON.stringify({
        userId: loginBody.user.id,
        credId: "cred-gh",
      }),
    }
  );
  assert.equal(decryptRes.status, 200);
  const decryptBody = await decryptRes.json();
  assert.equal(decryptBody.plaintext, secretToken);

  // 7. Gateway health mesh probes auth-vault as healthy
  const healthRes = await fetch(`${gwBase}/api/v1/gateway/health`);
  assert.equal(healthRes.status, 200);
  const healthBody = await healthRes.json();
  assert.equal(healthBody.gateway.status, "healthy");
  const authSvc = healthBody.services.find((s) => s.id === "svc-auth");
  assert.equal(authSvc.status, "healthy");
});
