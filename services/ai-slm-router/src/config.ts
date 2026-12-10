export const SLM_CONFIG = {
  port: Number(process.env.SLM_ROUTER_PORT || 8005),
  host: process.env.HOST || "0.0.0.0",
  ollamaUrl: process.env.OLLAMA_URL || "http://127.0.0.1:11434",
  defaultModel: process.env.SLM_DEFAULT_MODEL || "qwen2.5-coder:7b",
  groqApiKey: process.env.GROQ_API_KEY || "",
  groqModel: process.env.GROQ_MODEL || "qwen/qwen3.8-27b",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  geminiModel: process.env.GEMINI_MODEL || "gemini-2.0-flash",
};
