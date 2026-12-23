export const LINKEDIN_CONFIG = {
  port: Number(process.env.PORT || process.env.LINKEDIN_PORT || 8100),
  host: process.env.HOST || "0.0.0.0",
  databaseUrl: process.env.LINKEDIN_DATABASE_URL || "",
  firebaseProjectId:
    process.env.FIREBASE_PROJECT_ID ||
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||
    "spin-to-earn-2c4ad",
  jwtSecret:
    process.env.LINKEDIN_JWT_SECRET ||
    "standalone_linkedin_dev_secret_change_in_prod_32c",
  corsOrigins: (process.env.LINKEDIN_CORS_ORIGIN || "http://localhost:3100")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  groqApiKey: process.env.LINKEDIN_GROQ_API_KEY || "",
  geminiApiKey: process.env.LINKEDIN_GEMINI_API_KEY || "",
  dataFilePath:
    process.env.LINKEDIN_DATA_FILE ||
    new URL("../data/linkedin-store.json", import.meta.url).pathname.replace(
      /^\/([A-Za-z]:)/,
      "$1"
    ),
};
