import { AUTH_CONFIG } from "./config.ts";
import { buildAuthVaultApp } from "./app.ts";

const app = buildAuthVaultApp();

app.listen({ port: AUTH_CONFIG.port, host: AUTH_CONFIG.host }).then(() => {
  console.log(
    `[auth-vault-service] listening on http://${AUTH_CONFIG.host}:${AUTH_CONFIG.port}`
  );
});
