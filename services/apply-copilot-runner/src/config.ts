import path from "node:path";

export const COPILOT_CONFIG = {
  port: Number(process.env.COPILOT_PORT || 8004),
  host: process.env.HOST || "0.0.0.0",
  dailyCap: Number(process.env.COPILOT_DAILY_CAP || 15),
  dataFile:
    process.env.COPILOT_DATA_FILE ||
    path.join(
      process.env.VERCEL ||
        process.env.VERCEL_ENV ||
        process.env.AWS_LAMBDA_FUNCTION_NAME
        ? "/tmp/cadence-copilot"
        : path.join(process.cwd(), "data"),
      "copilot.json"
    ),
};
