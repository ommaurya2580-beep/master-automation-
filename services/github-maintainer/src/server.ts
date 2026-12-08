import type { IncomingMessage, ServerResponse } from "node:http";
import { GITHUB_CONFIG } from "./config.js";
import { buildGitHubMaintainerApp } from "./app.js";

const app = buildGitHubMaintainerApp();

if (!process.env.VERCEL) {
  app.listen({ port: GITHUB_CONFIG.port, host: GITHUB_CONFIG.host }).then(() => {
    console.log(
      `[github-maintainer] listening on http://${GITHUB_CONFIG.host}:${GITHUB_CONFIG.port}`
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
