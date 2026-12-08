import type { IncomingMessage, ServerResponse } from "node:http";
import { AUTH_CONFIG } from "./config.js";
import { buildAuthVaultApp } from "./app.js";

const app = buildAuthVaultApp();

if (!process.env.VERCEL) {
  app.listen({ port: AUTH_CONFIG.port, host: AUTH_CONFIG.host }).then(() => {
    console.log(
      `[auth-vault-service] listening on http://${AUTH_CONFIG.host}:${AUTH_CONFIG.port}`
    );
  });
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
) {
  await app.ready();
  app.server.emit("request", req, res);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = Object.assign(handler, { default: handler });
}
