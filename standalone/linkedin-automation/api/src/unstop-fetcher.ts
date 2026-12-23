export interface PublicJobCandidate {
  linkedinJobId: string;
  platform: "UNSTOP";
  title: string;
  company: string;
  location: string;
  workMode: string;
  applyType: "EASY_APPLY" | "EXTERNAL";
  jobUrl: string;
  description: string;
  closesAt: string;
  missingQuestions?: string[];
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function isRegistrationCurrentlyOpen(item: Record<string, unknown>): {
  open: boolean;
  closesAt: string;
} {
  const regOpen = Number(item.regn_open ?? 0);
  const topStatus = String(item.status || "").toUpperCase();
  if (regOpen !== 1 || topStatus === "CLOSED" || topStatus === "FINISHED") {
    return { open: false, closesAt: "" };
  }

  const reqs = (item.regnRequirements || {}) as Record<string, unknown>;
  const reqStatus = String(reqs.reg_status || item.reg_status || "").toUpperCase();
  if (reqStatus && reqStatus !== "STARTED" && reqStatus !== "OPEN") {
    return { open: false, closesAt: "" };
  }
  if (Boolean(reqs.isRegistrationFull)) {
    return { open: false, closesAt: "" };
  }

  const remainingTime = Number(reqs.remaining_time ?? item.remaining_time ?? 1);
  if (Number.isFinite(remainingTime) && remainingTime <= 0) {
    return { open: false, closesAt: "" };
  }

  const endDtRaw = String(reqs.end_regn_dt || item.end_date || item.end_regn_dt || "").trim();
  if (endDtRaw) {
    const endMs = Date.parse(endDtRaw);
    if (Number.isFinite(endMs) && endMs <= Date.now()) {
      return { open: false, closesAt: "" };
    }
  }

  const remainDays = String(reqs.remain_days || "").toLowerCase();
  if (remainDays.includes("ended") || remainDays.includes("closed")) {
    return { open: false, closesAt: "" };
  }

  return { open: true, closesAt: endDtRaw };
}

async function inspectUnstopOpportunityDetails(opportunityId: string): Promise<{
  isExternal: boolean;
  reason?: string;
  closesAt?: string;
  open?: boolean;
}> {
  try {
    const res = await fetch(`https://unstop.com/api/public/competition/${opportunityId}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; CadenceDiscoveryBot/1.0)",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { isExternal: false };
    const json = (await res.json()) as { data?: { competition?: Record<string, unknown> } };
    const comp = json?.data?.competition;
    if (!comp) return { isExternal: false };

    const reqs = (comp.regnRequirements || {}) as Record<string, unknown>;
    const endDtRaw = String(reqs.end_regn_dt || comp.end_date || "").trim();
    const remTime = Number(reqs.remaining_time ?? 1);
    const reqStatus = String(reqs.reg_status || "").toUpperCase();
    if (
      (reqStatus && reqStatus !== "STARTED") ||
      (Number.isFinite(remTime) && remTime <= 0) ||
      (endDtRaw && Number.isFinite(Date.parse(endDtRaw)) && Date.parse(endDtRaw) <= Date.now())
    ) {
      return { isExternal: false, open: false, closesAt: endDtRaw };
    }

    const regnUrl = String(comp.regn_url || "").trim();
    const externalUrl = String(comp.external_url || "").trim();
    const regnType = String(comp.regn_type || "").toLowerCase();
    if (regnUrl || externalUrl || regnType === "external") {
      return {
        isExternal: true,
        open: true,
        closesAt: endDtRaw,
        reason: "External company portal link (complete manually)",
      };
    }

    // Detect if custom extended questions beyond standard basic/resume fields are present
    const extForm = (reqs.player_extended_form || {}) as Record<string, unknown>;
    const extraCustomQuestions: string[] = [];
    for (const [sectionKey, sectionVal] of Object.entries(extForm)) {
      if (sectionKey === "resume_field" || !sectionVal || typeof sectionVal !== "object") continue;
      const secObj = sectionVal as Record<string, unknown>;
      if (secObj.enabled && Array.isArray(secObj.customFields)) {
        for (const f of secObj.customFields) {
          const title = String((f as Record<string, unknown>)?.title || "").trim();
          if (title) extraCustomQuestions.push(title);
        }
      }
    }
    if (Number(reqs.extendRegForm || 0) === 1 && extraCustomQuestions.length > 0) {
      return {
        isExternal: true,
        open: true,
        closesAt: endDtRaw,
        reason: `Unstop extended form: ${extraCustomQuestions.slice(0, 3).join(", ")}`,
      };
    }

    return { isExternal: false, open: true, closesAt: endDtRaw };
  } catch {
    return { isExternal: false };
  }
}

export async function discoverUnstopPublicOpportunities(params: {
  roleKeywords: string[];
  locations?: string[];
  jobType?: "INTERNSHIP" | "FULL_TIME" | "BOTH";
  perRoleLimit?: number;
}): Promise<{ jobs: PublicJobCandidate[]; errors: string[] }> {
  // Always prioritize Web Development + Software Development along with synced user roles
  const baseRoles = params.roleKeywords.map((r) => r.trim()).filter(Boolean);
  const queries = Array.from(
    new Set([
      "Web Development",
      "Software Development",
      ...baseRoles,
    ])
  ).slice(0, 5);

  const perPage = Math.min(20, Math.max(8, params.perRoleLimit ?? 15));
  const oppTypes =
    params.jobType === "FULL_TIME"
      ? ["jobs"]
      : params.jobType === "BOTH"
      ? ["internships", "jobs"]
      : ["internships"];

  const seenIds = new Set<string>();
  const rawOpenItems: Array<{ rawId: string; oppType: string; item: Record<string, unknown>; closesAt: string }> = [];
  const errors: string[] = [];

  for (const oppType of oppTypes) {
    for (const role of queries) {
      // oppstatus=open guarantees Unstop only returns currently open deadlines
      const url = `https://unstop.com/api/public/opportunity/search-result?opportunity=${encodeURIComponent(
        oppType
      )}&page=1&per_page=${perPage}&oppstatus=open&searchTerm=${encodeURIComponent(role)}`;
      try {
        const res = await fetch(url, {
          headers: {
            "User-Agent": "Mozilla/5.0 (compatible; CadenceDiscoveryBot/1.0)",
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(9000),
        });
        if (!res.ok) {
          errors.push(`Unstop ${oppType} HTTP ${res.status} for "${role}"`);
          continue;
        }
        const json = (await res.json()) as {
          data?: { data?: Array<Record<string, unknown>> };
        };
        const rows = json?.data?.data;
        if (!Array.isArray(rows)) continue;

        for (const item of rows) {
          const rawId = item.id != null ? String(item.id) : "";
          if (!rawId || seenIds.has(rawId)) continue;
          const openCheck = isRegistrationCurrentlyOpen(item);
          if (!openCheck.open) continue;

          seenIds.add(rawId);
          rawOpenItems.push({ rawId, oppType, item, closesAt: openCheck.closesAt });
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Unstop fetch failed for "${role}"`);
      }
    }
  }

  // Classify top 24 open candidates via detail metadata (server-side, zero Chrome tabs!)
  const topCandidates = rawOpenItems.slice(0, 24);
  const collected: PublicJobCandidate[] = [];

  const detailResults = await Promise.all(
    topCandidates.map((entry) => inspectUnstopOpportunityDetails(entry.rawId))
  );

  for (let i = 0; i < topCandidates.length; i++) {
    const { rawId, oppType, item, closesAt } = topCandidates[i];
    const detail = detailResults[i];
    if (detail.open === false) continue;

    const dedupId = `unstop_${rawId}`;
    const title = String(item.title || "").trim();
    const org = item.organisation as Record<string, unknown> | undefined;
    const company = String(org?.name || "Unstop Organization").trim();
    const seoUrl = String(item.seo_url || "").trim();
    const publicUrl = String(item.public_url || "").trim();
    const jobUrl = seoUrl
      ? seoUrl
      : publicUrl
      ? `https://unstop.com/${publicUrl.replace(/^\/+/, "")}`
      : `https://unstop.com/${oppType}/${rawId}`;

    if (!title || !company) continue;

    const addr = item.address_with_country_logo as Record<string, unknown> | undefined;
    const city = String(addr?.city || "").trim();
    const state = String(addr?.state || "").trim();
    const region = String(item.region || "").toLowerCase();
    const workMode = region === "online" ? "Remote" : region || "";
    const location =
      [city, state].filter(Boolean).join(", ") ||
      (workMode === "Remote" ? "Remote · India" : "India");

    const skillsList = Array.isArray(item.required_skills)
      ? (item.required_skills as Array<Record<string, unknown>>)
          .map((s) => String(s.skill_name || s.skill || "").trim())
          .filter(Boolean)
      : [];

    const details = `${skillsList.length > 0 ? `Skills: ${skillsList.join(", ")}. ` : ""}${stripHtml(
      String(item.details || "")
    )}`.slice(0, 4000);

    collected.push({
      linkedinJobId: dedupId,
      platform: "UNSTOP",
      title,
      company,
      location,
      workMode,
      applyType: detail.isExternal ? "EXTERNAL" : "EASY_APPLY",
      jobUrl,
      description: details,
      closesAt: detail.closesAt || closesAt || "",
      missingQuestions: detail.isExternal && detail.reason ? [detail.reason] : [],
    });
  }

  return { jobs: collected, errors };
}
