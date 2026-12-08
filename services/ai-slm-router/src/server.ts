import type { IncomingMessage, ServerResponse } from "node:http";
import { SLM_CONFIG } from "./config.js";
import { buildSlmRouterApp } from "./app.js";

const app = buildSlmRouterApp();

if (!process.env.VERCEL) {
  app.listen({ port: SLM_CONFIG.port, host: SLM_CONFIG.host }).then(() => {
    console.log(
      `[ai-slm-router] listening on http://${SLM_CONFIG.host}:${SLM_CONFIG.port}`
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
