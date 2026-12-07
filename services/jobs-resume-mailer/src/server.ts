import { JOBS_CONFIG } from "./config.ts";
import { buildJobsMailerApp } from "./app.ts";

const app = buildJobsMailerApp();

app.listen({ port: JOBS_CONFIG.port, host: JOBS_CONFIG.host }).then(() => {
  console.log(
    `[jobs-resume-mailer] listening on http://${JOBS_CONFIG.host}:${JOBS_CONFIG.port}`
  );
});
