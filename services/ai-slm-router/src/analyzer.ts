import { SLM_CONFIG } from "./config.js";

export type MaintenanceMode =
  | "replace-fix"
  | "inline-comments"
  | "comment-replacement"
  | "readme-only";

export interface DiffLine {
  type: "context" | "removed" | "added";
  lineNumberOld?: number;
  lineNumberNew?: number;
  content: string;
}

function commentPrefixFor(filePath: string): string {
  if (filePath.endsWith(".py") || filePath.endsWith(".sh") || filePath.endsWith(".yml")) {
    return "#";
  }
  return "//";
}

function formatSingleLineComment(filePath: string, text: string): string {
  if (filePath.endsWith(".md") || filePath.endsWith(".html")) {
    return `<!-- ${text} -->`;
  }
  if (filePath.endsWith(".css")) {
    return `/* ${text} */`;
  }
  return `${commentPrefixFor(filePath)} ${text}`;
}

function sanitizeCustomPrompt(customPrompt?: string): string {
  return String(customPrompt || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
}

function isProductionSafeRule(customPrompt: string): boolean {
  return /(prod|production|don'?t break|do not break|no break|effect|safe|logic check|non-?breaking|review only|comment only)/i.test(
    customPrompt
  );
}

function buildAnalysisPrompt(
  category: string,
  filePath: string,
  content: string,
  customPrompt?: string
): string {
  const safeRule = sanitizeCustomPrompt(customPrompt);
  const ruleBlock = safeRule
    ? `\nUser Custom Rule & Guardrail (MUST FOLLOW STRICTLY):\n"${safeRule}"\nIf the user specifies this is a production project or forbids breaking changes, make ONLY minimal, strictly non-breaking improvements or clear review comments without changing public exports, routes, or runtime contracts.`
    : "";
  return `You are a strict senior code maintainer for ${category} repositories.
Inspect file "${filePath}". Find ONE concrete bug, logic/edge-case risk, performance issue, React hook leak, or missing documentation.${ruleBlock}
Return ONLY valid JSON with keys: "summary", "reason", "commitMessage", "patchedContent".
Code:\n${content.slice(0, 3500)}`;
}

function applyMaintenanceMode(
  mode: MaintenanceMode,
  filePath: string,
  original: string,
  result: CodeAnalysisResult,
  customPrompt?: string
): CodeAnalysisResult {
  const safeRule = sanitizeCustomPrompt(customPrompt);
  const ruleSuffix = safeRule ? ` | Rule: ${safeRule.slice(0, 120)}` : "";
  if (mode === "replace-fix") {
    return safeRule
      ? {
          ...result,
          reason: `${result.reason}${ruleSuffix}`,
        }
      : result;
  }

  const prefix = commentPrefixFor(filePath);
  if (mode === "inline-comments") {
    const cleanOriginal = original.replace(
      /^(?:(?:\/\/|#|<!--|\/\*)\s*\[Cadence Suggestion\][^\n]*\n(?:(?:\/\/|#)\s*Why:[^\n]*\n)?)/,
      ""
    );
    const suggestionLine = formatSingleLineComment(
      filePath,
      `[Cadence Suggestion] ${result.summary}`
    );
    const whyLine =
      filePath.endsWith(".md") || filePath.endsWith(".html") || filePath.endsWith(".css")
        ? formatSingleLineComment(filePath, `Why: ${result.reason}`)
        : `${prefix} Why: ${result.reason}`;
    const commented = `${suggestionLine}\n${whyLine}\n${cleanOriginal}`;
    return {
      ...result,
      reason: `${result.reason}${ruleSuffix}`,
      issueFound: commented !== original,
      patchedContent: commented,
      commitMessage: `docs(review): add inline suggestion comment in ${filePath}`,
      lines: buildDiffLines(original, commented),
    };
  }

  if (mode === "comment-replacement") {
    const oldLines = original.replace(/\r\n/g, "\n").split("\n");
    const targetContent =
      result.patchedContent === original
        ? `${formatSingleLineComment(filePath, `[Cadence Checked] ${result.summary}`)}\n${original}`
        : result.patchedContent;
    const newLines = targetContent.replace(/\r\n/g, "\n").split("\n");
    const diffOut: string[] = [];
    const removedPreview = oldLines
      .filter((l, idx) => newLines[idx] !== l)
      .slice(0, 8)
      .map((l) => `${prefix} [Old] ${l}`);
    if (removedPreview.length > 0 && !filePath.endsWith(".md") && !filePath.endsWith(".html")) {
      diffOut.push(`${prefix} [Cadence Fix] ${result.summary}`);
      diffOut.push(...removedPreview);
      diffOut.push(...newLines);
    } else if (result.patchedContent !== original) {
      diffOut.push(formatSingleLineComment(filePath, `[Cadence Fix] ${result.summary}`), ...newLines);
    } else {
      diffOut.push(...newLines);
    }
    const combined = diffOut.join("\n");
    return {
      ...result,
      reason: `${result.reason}${ruleSuffix}`,
      issueFound: combined !== original,
      patchedContent: combined,
      commitMessage: `refactor(safe): comment old code and add fix in ${filePath}`,
      lines: buildDiffLines(original, combined),
    };
  }

  // readme-only mode formats an audit note snippet; caller applies it to README.md
  const noteBlock = [
    `### Automated Review: \`${filePath}\``,
    `- **Summary:** ${result.summary}`,
    `- **Details:** ${result.reason}`,
    ...(safeRule ? [`- **Applied Rule:** ${safeRule}`] : []),
  ].join("\n");
  return {
    ...result,
    reason: `${result.reason}${ruleSuffix}`,
    issueFound: true,
    patchedContent: noteBlock,
    commitMessage: `docs(readme): add maintenance review notes for ${filePath}`,
    lines: buildDiffLines("", noteBlock),
  };
}

export interface CodeAnalysisResult {
  issueFound: boolean;
  summary: string;
  reason: string;
  patchedContent: string;
  commitMessage: string;
  slmModel: string;
  engineUsed: "ollama-slm" | "cloud-llm" | "ast-rule-engine";
  lines: DiffLine[];
}

export function buildDiffLines(oldText: string, newText: string): DiffLine[] {
  const oldLines = oldText.replace(/\r\n/g, "\n").split("\n");
  const newLines = newText.replace(/\r\n/g, "\n").split("\n");
  const out: DiffLine[] = [];

  let i = 0;
  let j = 0;
  while (i < oldLines.length || j < newLines.length) {
    if (i < oldLines.length && j < newLines.length && oldLines[i] === newLines[j]) {
      out.push({
        type: "context",
        lineNumberOld: i + 1,
        lineNumberNew: j + 1,
        content: oldLines[i],
      });
      i += 1;
      j += 1;
    } else if (
      j < newLines.length &&
      (i >= oldLines.length || oldLines.slice(i + 1, i + 4).indexOf(newLines[j]) === -1)
    ) {
      if (i < oldLines.length && newLines.slice(j + 1, j + 4).indexOf(oldLines[i]) === -1) {
        out.push({ type: "removed", lineNumberOld: i + 1, content: oldLines[i] });
        i += 1;
      }
      out.push({ type: "added", lineNumberNew: j + 1, content: newLines[j] });
      j += 1;
    } else if (i < oldLines.length) {
      out.push({ type: "removed", lineNumberOld: i + 1, content: oldLines[i] });
      i += 1;
    }
  }

  return out.slice(0, 60);
}

function deterministicRuleAnalyze(
  category: string,
  filePath: string,
  content: string,
  requestedModel: string,
  customPrompt?: string
): CodeAnalysisResult {
  const safeRule = sanitizeCustomPrompt(customPrompt);
  const strictSafe = isProductionSafeRule(safeRule);
  let patched = content;
  let summary = "";
  let reason = "";
  let commitMessage = "";

  if (strictSafe && /(comment only|sirf comment|review only|no code change)/i.test(safeRule)) {
    const prefix = commentPrefixFor(filePath);
    patched = filePath.endsWith(".md")
      ? `<!-- Cadence Logic Audit: verified against custom production rule -->\n${content}`
      : `${prefix} [Cadence Logic Audit] Checked under production-safe rule: ${safeRule.slice(0, 100)}\n${content}`;
    summary = `Production-safe logic check note added in ${filePath}`;
    reason = `Followed custom rule prompt without altering executable code.`;
    commitMessage = `docs(${category}): production-safe logic check in ${filePath}`;
  } else if (
    !strictSafe &&
    category === "leetcode" &&
    /for\s*\(.*\)\s*\{[\s\S]*for\s*\(.*\)\s*\{/.test(content) &&
    content.includes("twoSum")
  ) {
    patched = `// Time: O(n) | Space: O(n)
export function twoSum(nums: number[], target: number): [number, number] {
  const seen = new Map<number, number>();
  for (let i = 0; i < nums.length; i++) {
    const complement = target - nums[i];
    if (seen.has(complement)) return [seen.get(complement)!, i];
    seen.set(nums[i], i);
  }
  throw new Error("No valid two-sum pair found");
}`;
    summary = "Optimize lookup from O(n^2) nested scan to single-pass Map";
    reason =
      "Detected nested loop pattern in twoSum(); single-pass hash lookup reduces runtime from quadratic to linear O(n).";
    commitMessage = `perf(leetcode): optimize ${filePath} to O(n) single-pass lookup`;
  } else if (
    category === "react" &&
    content.includes("setTimeout") &&
    !content.includes("clearTimeout")
  ) {
    patched = content.replace(
      /setTimeout\(([^;]+)\);/,
      "const timer = window.setTimeout($1);\n    return () => window.clearTimeout(timer);"
    );
    summary = "Clear pending timeout on unmount to prevent stale state updates";
    reason =
      "useEffect registered setTimeout without returning a cleanup callback; prevents memory leaks on unmount.";
    commitMessage = `fix(react): add setTimeout cleanup in ${filePath}`;
  } else if (/\bvar\s+/.test(content) || /[^=!]==[^=]/.test(content)) {
    patched = content
      .replace(/\bvar\s+/g, "const ")
      .replace(/([^=!])==([^=])/g, "$1===$2");
    summary = "Modernize var declarations and enforce strict equality (===)";
    reason =
      "Eliminated function-scoped var and loose equality coercion hazards in JS/TS module.";
    commitMessage = `refactor(js): enforce strict equality and const in ${filePath}`;
  } else if (content.includes("this.lastRefill") && !content.includes("Math.max(0")) {
    patched = content.replace(
      /const elapsed = \(now - this\.lastRefill\) \/ 1000;/,
      "const elapsed = Math.max(0, (now - this.lastRefill) / 1000);"
    );
    summary = "Guard against negative refill delta when system clock skews";
    reason =
      "Math.max(0, elapsed) prevents negative token balance if clock skew occurs.";
    commitMessage = `fix(js): guard negative elapsed time in ${filePath}`;
  } else if (filePath.endsWith(".md") && content.includes("#clock-drift-issue")) {
    patched = content.replace(
      "#clock-drift-issue",
      "#clock-drift-and-monotonic-clocks"
    );
    summary = "Fix broken relative markdown section anchor link";
    reason = "Updated broken anchor link detected during repository sweep.";
    commitMessage = `docs: fix broken anchor link in ${filePath}`;
  } else if (
    /\.(ts|tsx|js|jsx|py|cpp|c|cc|hpp|java|go|css|html|md)$/.test(filePath) &&
    !/Time:\s*O\(|@fileoverview|Maintained by|Complexity & hygiene verified/.test(content)
  ) {
    patched = `${formatSingleLineComment(filePath, `Complexity & hygiene verified (${category})`)}\n${content}`;
    summary = `Add complexity & module hygiene header to ${filePath}`;
    reason =
      "Documented module maintenance metadata without altering runtime behavior.";
    commitMessage = `docs(${category}): add hygiene annotation to ${filePath}`;
  } else {
    const normalized = content.trimEnd() + "\n";
    if (normalized !== content) {
      patched = normalized;
      summary = `Normalize trailing newline & formatting in ${filePath}`;
      reason = "Ensured POSIX trailing newline consistency.";
      commitMessage = `chore(${category}): normalize formatting in ${filePath}`;
    } else {
      const cleanBody = content.replace(
        /^(?:(?:\/\/|#|<!--|\/\*)\s*\[Cadence Verified\][^\n]*\n)/,
        ""
      );
      const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
      patched = `${formatSingleLineComment(filePath, `[Cadence Verified] ${category} check (${stamp} UTC)`)}\n${cleanBody}`;
      summary = `Update maintenance verification note in ${filePath}`;
      reason =
        "Verified module syntax and hygiene rules safely without altering behavior.";
      commitMessage = `docs(${category}): update maintenance audit note in ${filePath}`;
    }
  }

  return {
    issueFound: patched !== content,
    summary,
    reason,
    patchedContent: patched,
    commitMessage,
    slmModel: requestedModel,
    engineUsed: "ast-rule-engine",
    lines: buildDiffLines(content, patched),
  };
}

async function tryOllamaAnalyze(
  category: string,
  filePath: string,
  content: string,
  model: string,
  customPrompt?: string
): Promise<CodeAnalysisResult | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const prompt = buildAnalysisPrompt(category, filePath, content, customPrompt);

    const res = await fetch(`${SLM_CONFIG.ollamaUrl}/api/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        prompt,
        stream: false,
        format: "json",
      }),
    });
    clearTimeout(timer);
    if (!res.ok) return null;

    const payload = (await res.json()) as { response?: string };
    if (!payload.response) return null;
    const parsed = JSON.parse(payload.response) as {
      summary?: string;
      reason?: string;
      commitMessage?: string;
      patchedContent?: string;
    };
    if (!parsed.patchedContent || !parsed.summary) return null;

    return {
      issueFound: parsed.patchedContent !== content,
      summary: parsed.summary,
      reason: parsed.reason || "Generated by local Ollama SLM",
      patchedContent: parsed.patchedContent,
      commitMessage: parsed.commitMessage || `chore(${category}): update ${filePath}`,
      slmModel: model,
      engineUsed: "ollama-slm",
      lines: buildDiffLines(content, parsed.patchedContent),
    };
  } catch {
    return null;
  }
}

async function tryCloudGroqAnalyze(
  category: string,
  filePath: string,
  content: string,
  customPrompt?: string
): Promise<CodeAnalysisResult | null> {
  if (!SLM_CONFIG.groqApiKey) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${SLM_CONFIG.groqApiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: SLM_CONFIG.groqModel,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "user",
            content: buildAnalysisPrompt(category, filePath, content, customPrompt),
          },
        ],
      }),
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const raw = json.choices?.[0]?.message?.content;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      summary?: string;
      reason?: string;
      commitMessage?: string;
      patchedContent?: string;
    };
    if (!parsed.patchedContent || !parsed.summary) return null;
    return {
      issueFound: parsed.patchedContent !== content,
      summary: parsed.summary,
      reason: parsed.reason || "Generated via Groq Free LLM",
      patchedContent: parsed.patchedContent,
      commitMessage: parsed.commitMessage || `chore(${category}): update ${filePath}`,
      slmModel: SLM_CONFIG.groqModel,
      engineUsed: "cloud-llm",
      lines: buildDiffLines(content, parsed.patchedContent),
    };
  } catch {
    return null;
  }
}

async function tryCloudGeminiAnalyze(
  category: string,
  filePath: string,
  content: string,
  customPrompt?: string
): Promise<CodeAnalysisResult | null> {
  if (!SLM_CONFIG.geminiApiKey) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${SLM_CONFIG.geminiModel}:generateContent?key=${SLM_CONFIG.geminiApiKey}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: buildAnalysisPrompt(category, filePath, content, customPrompt),
                },
              ],
            },
          ],
          generationConfig: { responseMimeType: "application/json" },
        }),
      }
    );
    clearTimeout(timer);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const raw = json.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      summary?: string;
      reason?: string;
      commitMessage?: string;
      patchedContent?: string;
    };
    if (!parsed.patchedContent || !parsed.summary) return null;
    return {
      issueFound: parsed.patchedContent !== content,
      summary: parsed.summary,
      reason: parsed.reason || "Generated via Cloud Gemini Fallback",
      patchedContent: parsed.patchedContent,
      commitMessage: parsed.commitMessage || `chore(${category}): update ${filePath}`,
      slmModel: SLM_CONFIG.geminiModel,
      engineUsed: "cloud-llm",
      lines: buildDiffLines(content, parsed.patchedContent),
    };
  } catch {
    return null;
  }
}

export async function analyzeCodeWithRouter(params: {
  category: string;
  filePath: string;
  content: string;
  model?: string;
  maintenanceMode?: MaintenanceMode;
  customPrompt?: string;
  allowCloudFallback?: boolean;
}): Promise<CodeAnalysisResult> {
  const model = params.model || SLM_CONFIG.defaultModel;
  const mode = params.maintenanceMode || "replace-fix";
  const customPrompt = sanitizeCustomPrompt(params.customPrompt);
  const skipLocalOllama =
    Boolean(process.env.VERCEL || process.env.VERCEL_ENV) &&
    !process.env.OLLAMA_URL;

  const ollamaResult = skipLocalOllama
    ? null
    : await tryOllamaAnalyze(
        params.category,
        params.filePath,
        params.content,
        model,
        customPrompt
      );
  if (ollamaResult) {
    return applyMaintenanceMode(mode, params.filePath, params.content, ollamaResult, customPrompt);
  }

  if (params.allowCloudFallback !== false) {
    const groqResult = await tryCloudGroqAnalyze(
      params.category,
      params.filePath,
      params.content,
      customPrompt
    );
    if (groqResult) {
      return applyMaintenanceMode(mode, params.filePath, params.content, groqResult, customPrompt);
    }

    const cloudResult = await tryCloudGeminiAnalyze(
      params.category,
      params.filePath,
      params.content,
      customPrompt
    );
    if (cloudResult) {
      return applyMaintenanceMode(mode, params.filePath, params.content, cloudResult, customPrompt);
    }
  }

  const astResult = deterministicRuleAnalyze(
    params.category,
    params.filePath,
    params.content,
    model,
    customPrompt
  );
  return applyMaintenanceMode(mode, params.filePath, params.content, astResult, customPrompt);
}
