function parseKeyList(single?: string, multi?: string): string[] {
  const combined = `${multi || ""},${single || ""}`;
  return Array.from(
    new Set(
      combined
        .split(/[\s,;]+/)
        .map((k) => k.trim())
        .filter(Boolean)
    )
  );
}

export const SLM_CONFIG = {
  port: Number(process.env.PORT || process.env.SLM_ROUTER_PORT || 8005),
  host: process.env.HOST || "0.0.0.0",
  internalSecret:
    process.env.INTERNAL_MESH_SECRET || "cadence_internal_mesh_secret_v1",
  requireInternalSecret:
    process.env.REQUIRE_INTERNAL_SECRET === "true" ||
    process.env.VERCEL_ENV === "production" ||
    process.env.RENDER === "true",
  ollamaUrl: process.env.OLLAMA_URL || "http://127.0.0.1:11434",
  defaultModel: process.env.SLM_DEFAULT_MODEL || "qwen2.5-coder:7b",
  groqApiKey: process.env.GROQ_API_KEY || "",
  groqApiKeys: parseKeyList(process.env.GROQ_API_KEY, process.env.GROQ_API_KEYS),
  groqModel: process.env.GROQ_MODEL || "qwen/qwen3.8-27b",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  geminiApiKeys: parseKeyList(process.env.GEMINI_API_KEY, process.env.GEMINI_API_KEYS),
  geminiModel: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
  getGroqApiKeys(): string[] {
    const dynamic = parseKeyList(process.env.GROQ_API_KEY, process.env.GROQ_API_KEYS);
    return dynamic.length > 0 ? dynamic : this.groqApiKeys;
  },
  getGeminiApiKeys(): string[] {
    const dynamic = parseKeyList(process.env.GEMINI_API_KEY, process.env.GEMINI_API_KEYS);
    return dynamic.length > 0 ? dynamic : this.geminiApiKeys;
  },
};
