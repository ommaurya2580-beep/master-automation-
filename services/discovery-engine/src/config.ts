export const DISCOVERY_CONFIG = {
  port: Number(process.env.PORT || process.env.DISCOVERY_PORT || 8010),
  host: process.env.HOST || "0.0.0.0",
  databaseUrl: process.env.DISCOVERY_DATABASE_URL || "",
  discoverySecret:
    process.env.DISCOVERY_SECRET || "cadence_discovery_dev_secret_change_me",
  serperApiKey: process.env.DISCOVERY_SERPER_API_KEY || "",
  corsOrigins: (process.env.DISCOVERY_CORS_ORIGIN || "http://localhost:3000")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  cadenceJobsApiUrl: process.env.CADENCE_JOBS_API_URL || "",
  internalMeshSecret: process.env.INTERNAL_MESH_SECRET || "",
  schedulerEnabled: process.env.DISCOVERY_SCHEDULER_ENABLED !== "false",
  defaultScheduleTimesIst: (
    process.env.DISCOVERY_SCHEDULE_TIMES_IST || "08:00,14:00,20:00"
  )
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^\d{2}:\d{2}$/.test(s)),
  dataFilePath:
    process.env.DISCOVERY_DATA_FILE ||
    new URL("../data/discovery-store.json", import.meta.url).pathname.replace(
      /^\/([A-Za-z]:)/,
      "$1"
    ),
};
