import type { IncomingMessage, ServerResponse } from "node:http";
import { JOBS_CONFIG } from "./config.ts";
import { buildJobsMailerApp } from "./app.ts";

const app = buildJobsMailerApp();

if (!process.env.VERCEL) {
  app.listen({ port: JOBS_CONFIG.port, host: JOBS_CONFIG.host }).then(() => {
    console.log(
      `[jobs-resume-mailer] listening on http://${JOBS_CONFIG.host}:${JOBS_CONFIG.port}`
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
