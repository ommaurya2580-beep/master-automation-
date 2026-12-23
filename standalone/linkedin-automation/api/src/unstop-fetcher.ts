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

export async function discoverUnstopPublicOpportunities(params: {
  roleKeywords: string[];
  locations?: string[];
  jobType?: "INTERNSHIP" | "FULL_TIME" | "BOTH";
  perRoleLimit?: number;
}): Promise<{ jobs: PublicJobCandidate[]; errors: string[] }> {
  const roles = params.roleKeywords.map((r) => r.trim()).filter(Boolean).slice(0, 4);
  const perPage = Math.min(20, Math.max(5, params.perRoleLimit ?? 12));
  const oppTypes =
    params.jobType === "FULL_TIME"
      ? ["jobs"]
      : params.jobType === "BOTH"
      ? ["internships", "jobs"]
      : ["internships"];

  const seenIds = new Set<string>();
  const collected: PublicJobCandidate[] = [];
  const errors: string[] = [];

  for (const oppType of oppTypes) {
    for (const role of roles) {
      const url = `https://unstop.com/api/public/opportunity/search-result?opportunity=${encodeURIComponent(
        oppType
      )}&page=1&per_page=${perPage}&searchTerm=${encodeURIComponent(role)}`;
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
          const regOpen = Number(item.regn_open ?? 1);
          const regStatus = String(item.reg_status || "").toUpperCase();
          const status = String(item.status || "").toUpperCase();
          if (!rawId || regOpen === 0 || regStatus === "FINISHED" || status === "CLOSED") {
            continue;
          }

          const dedupId = `unstop_${rawId}`;
          if (seenIds.has(dedupId)) continue;
          seenIds.add(dedupId);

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

          const details = stripHtml(String(item.details || "")).slice(0, 4000);

          collected.push({
            linkedinJobId: dedupId,
            platform: "UNSTOP",
            title,
            company,
            location,
            workMode,
            applyType: "EASY_APPLY",
            jobUrl,
            description: details,
          });
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Unstop fetch failed for "${role}"`);
      }
    }
  }

  return { jobs: collected, errors };
}
