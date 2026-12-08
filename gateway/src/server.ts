import type { IncomingMessage, ServerResponse } from "node:http";
import { GATEWAY_CONFIG } from "./config.js";
import { buildGatewayApp } from "./app.js";

const app = buildGatewayApp();

if (!process.env.VERCEL) {
  app.listen({ port: GATEWAY_CONFIG.port, host: GATEWAY_CONFIG.host }).then(() => {
    console.log(
      `[api-gateway] listening on http://${GATEWAY_CONFIG.host}:${GATEWAY_CONFIG.port}`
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
