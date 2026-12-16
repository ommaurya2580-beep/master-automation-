import Fastify, { type FastifyInstance } from "fastify";
import { analyzeCodeWithRouter, type MaintenanceMode } from "./analyzer.js";
import { SLM_CONFIG } from "./config.js";
import { parseResumeWithSlm } from "./resume-parser.js";

export function buildSlmRouterApp(): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 10 * 1024 * 1024 });

  app.addHook("preHandler", async (req, reply) => {
    const urlPath = req.url.split("?")[0];
    if (urlPath === "/" || urlPath === "/health" || urlPath === "/models") {
      return;
    }
    if (
      SLM_CONFIG.requireInternalSecret &&
      req.headers["x-internal-secret"] !== SLM_CONFIG.internalSecret
    ) {
      return reply.code(401).send({ error: "Untrusted internal SLM request" });
    }
  });

  app.get("/", async () => ({
    service: "ai-slm-router",
    status: "healthy",
    port: SLM_CONFIG.port,
  }));

  app.get("/health", async () => ({
    service: "ai-slm-router",
    status: "healthy",
    port: SLM_CONFIG.port,
    cloudFallbackConfigured: Boolean(
      SLM_CONFIG.getGroqApiKeys().length > 0 || SLM_CONFIG.getGeminiApiKeys().length > 0
    ),
    astFallbackReady: true,
    defaultModel: SLM_CONFIG.defaultModel,
  }));

  app.get("/models", async () => {
    let localModels: string[] = [];
    let ollamaOnline = false;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 500);
      const res = await fetch(`${SLM_CONFIG.ollamaUrl}/api/tags`, {
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        ollamaOnline = true;
        const data = (await res.json()) as { models?: { name: string }[] };
        localModels = (data.models || []).map((m) => m.name);
      }
    } catch {
      ollamaOnline = false;
    }

    return {
      ollamaOnline,
      localModels,
      configuredPresets: ["qwen2.5-coder:7b", "llama3.2:3b", "phi3:mini"],
      cloudFallback: SLM_CONFIG.geminiApiKey ? SLM_CONFIG.geminiModel : null,
      astRuleEngine: "active",
    };
  });

  app.post<{
    Body: {
      category?: string;
      filePath?: string;
      content?: string;
      model?: string;
      maintenanceMode?: MaintenanceMode;
      customPrompt?: string;
      allowCloudFallback?: boolean;
    };
  }>("/analyze-code", async (req, reply) => {
    const {
      category,
      filePath,
      content,
      model,
      maintenanceMode,
      customPrompt,
      allowCloudFallback,
    } = req.body || {};
    if (!filePath || typeof content !== "string") {
      return reply
        .code(400)
        .send({ error: "filePath and content string are required" });
    }

    const result = await analyzeCodeWithRouter({
      category: category || "javascript",
      filePath,
      content,
      model,
      maintenanceMode,
      customPrompt,
      allowCloudFallback,
    });
    return result;
  });

  app.post<{
    Body: {
      roleName?: string;
      company?: string;
      jdSummary?: string;
      resumeFileName?: string;
      candidateName?: string;
    };
  }>("/generate-email", async (req, reply) => {
    const {
      roleName,
      company,
      jdSummary,
      resumeFileName,
      candidateName = "Om Maurya",
    } = req.body || {};
    if (!roleName || !company) {
      return reply
        .code(400)
        .send({ error: "roleName and company are required" });
    }

    const subject = `Application: ${roleName} — ${candidateName}`;
    const body = `Hi ${company} Team,

I noticed your opening for the ${roleName} position${jdSummary ? ` (${jdSummary.slice(0, 110)})` : ""} and wanted to apply directly.

I have attached my dedicated role resume (${resumeFileName || "Resume.pdf"}) aligned with this track. I would welcome a quick conversation on how I can contribute immediately.

Best regards,
${candidateName}`;

    return {
      subject,
      body,
      engineUsed: "slm-template-synthesizer",
    };
  });

  app.post<{
    Body: {
      pdfType?: "text" | "scanned";
      cleanedText?: string;
      embeddedLinks?: string[];
      pdfBase64?: string;
      fileName?: string;
    };
  }>("/parse-resume", async (req, reply) => {
    const body = req.body || {};
    const pdfType = body.pdfType === "scanned" ? "scanned" : "text";
    const cleanedText = typeof body.cleanedText === "string" ? body.cleanedText : "";
    const embeddedLinks = Array.isArray(body.embeddedLinks) ? body.embeddedLinks : [];
    const pdfBase64 = typeof body.pdfBase64 === "string" ? body.pdfBase64 : undefined;

    if (!cleanedText.trim() && !pdfBase64) {
      return reply
        .code(400)
        .send({ error: "cleanedText or pdfBase64 is required" });
    }

    const parsed = await parseResumeWithSlm({
      pdfType,
      cleanedText,
      embeddedLinks,
      pdfBase64,
      fileName: body.fileName,
    });
    if (!parsed) {
      return { ok: false, parsed: null };
    }
    return { ok: true, parsed };
  });

  return app;
}

let vercelApp: FastifyInstance | null = null;
export default async function handler(
  req: import("node:http").IncomingMessage,
  res: import("node:http").ServerResponse
) {
  if (!vercelApp) vercelApp = buildSlmRouterApp();
  await vercelApp.ready();
  vercelApp.server.emit("request", req, res);
}
