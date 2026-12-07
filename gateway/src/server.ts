import { GATEWAY_CONFIG } from "./config.ts";
import { buildGatewayApp } from "./app.ts";

const app = buildGatewayApp();

app.listen({ port: GATEWAY_CONFIG.port, host: GATEWAY_CONFIG.host }).then(() => {
  console.log(
    `[api-gateway] listening on http://${GATEWAY_CONFIG.host}:${GATEWAY_CONFIG.port}`
  );
});
