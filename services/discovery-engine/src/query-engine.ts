export interface QueryExpansionInput {
  roles: string[];
  skills?: string[];
  locations?: string[];
  includeStartupEnquiry?: boolean;
}

export interface ExpandedQueryPlan {
  roleSearchQueries: string[];
  atsProbeQueries: string[];
  careerDomainQueries: string[];
  contactLookupQueries: string[];
  totalQueries: number;
}

const DEFAULT_ROLES = [
  "Backend Developer Intern",
  "Full Stack Developer Intern",
  "AI ML Intern",
];

const DEFAULT_LOCATIONS = ["India", "Noida", "Delhi NCR", "Remote India"];

export function generateDynamicQueries(input: QueryExpansionInput): ExpandedQueryPlan {
  const roles = (input.roles && input.roles.length > 0 ? input.roles : DEFAULT_ROLES)
    .map((r) => r.trim())
    .filter(Boolean)
    .slice(0, 8);
  const skills = (input.skills || [])
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 6);
  const locations = (
    input.locations && input.locations.length > 0 ? input.locations : DEFAULT_LOCATIONS
  )
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 6);

  const roleSearchQueries = new Set<string>();
  const atsProbeQueries = new Set<string>();
  const careerDomainQueries = new Set<string>();
  const contactLookupQueries = new Set<string>();

  for (const role of roles) {
    for (const loc of locations.slice(0, 3)) {
      roleSearchQueries.add(`"${role}" "${loc}" 2026`);
    }
    if (skills.length > 0) {
      roleSearchQueries.add(`"${role}" (${skills.slice(0, 3).join(" OR ")})`);
    }
    atsProbeQueries.add(`site:boards.greenhouse.io "${role}"`);
    atsProbeQueries.add(`site:jobs.lever.co "${role}"`);
    atsProbeQueries.add(`site:jobs.ashbyhq.com "${role}"`);
    careerDomainQueries.add(`intitle:"careers" "${role}"`);
  }

  if (input.includeStartupEnquiry !== false) {
    for (const loc of locations.slice(0, 2)) {
      careerDomainQueries.add(`"startup" "internship" "${loc}" "careers"`);
    }
  }

  contactLookupQueries.add(`"careers@" OR "hr@" OR "talent@" "internship" "${locations[0]}"`);

  const plan: ExpandedQueryPlan = {
    roleSearchQueries: Array.from(roleSearchQueries),
    atsProbeQueries: Array.from(atsProbeQueries),
    careerDomainQueries: Array.from(careerDomainQueries),
    contactLookupQueries: Array.from(contactLookupQueries),
    totalQueries: 0,
  };
  plan.totalQueries =
    plan.roleSearchQueries.length +
    plan.atsProbeQueries.length +
    plan.careerDomainQueries.length +
    plan.contactLookupQueries.length;
  return plan;
}
