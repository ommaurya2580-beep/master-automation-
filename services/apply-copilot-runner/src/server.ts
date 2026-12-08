import type { IncomingMessage, ServerResponse } from "node:http";
import { COPILOT_CONFIG } from "./config.js";
import { buildCopilotApp } from "./app.js";

const app = buildCopilotApp();

if (!process.env.VERCEL) {
  app.listen({ port: COPILOT_CONFIG.port, host: COPILOT_CONFIG.host }).then(() => {
    console.log(
      `[apply-copilot-runner] listening on http://${COPILOT_CONFIG.host}:${COPILOT_CONFIG.port}`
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
