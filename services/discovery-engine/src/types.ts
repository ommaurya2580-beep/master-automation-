export type SourceCategory =
  | "PUBLIC_JOB_API"
  | "ATS_BOARD"
  | "COMPANY_CAREERS"
  | "STARTUP_DIRECTORY"
  | "SEARCH_ENGINE"
  | "RESTRICTED_PORTAL";

export type SourceCoverageStatus =
  | "Checked"
  | "Failed"
  | "Access Restricted"
  | "API Limit Reached"
  | "Not Configured";

export interface CompanyRecord {
  id: string;
  companyCode: string;
  domain: string;
  name: string;
  industry: string;
  companyType: string;
  products: string[];
  services: string[];
  technologyStack: string[];
  careersUrl: string;
  atsProvider: string;
  atsBoardSlug: string;
  researchStatus: "PENDING" | "RESEARCHED" | "PARTIAL";
  lastResearchedAt: string | null;
  createdAt: string;
}

export interface OpportunityRecord {
  id: string;
  companyId: string;
  canonicalHash: string;
  title: string;
  normalizedTitle: string;
  location: string;
  workMode: string;
  opportunityType: "INTERNSHIP" | "FULL_TIME" | "FRESHER";
  isExploratoryStartup: boolean;
  description: string;
  requiredSkills: string[];
  applyUrl: string;
  status: "ACTIVE" | "EXPIRED" | "CLOSED";
  firstSeenAt: string;
  lastVerifiedAt: string;
}

export interface OpportunitySourceRecord {
  id: string;
  opportunityId: string;
  sourceName: string;
  sourceUrl: string;
  externalJobId: string;
  discoveredAt: string;
}

export interface ContactRecord {
  id: string;
  companyId: string;
  email: string;
  fullName: string;
  designation: string;
  verificationStatus:
    | "verified_public"
    | "mx_verified"
    | "domain_valid"
    | "sales_only"
    | "syntax_valid"
    | "not_found";
  mxHost: string;
  isRoleBlocked: boolean;
  createdAt: string;
}

export interface DiscoveryRunRecord {
  id: string;
  userId: string;
  triggerSource: string;
  queriesGenerated: number;
  companiesDiscovered: number;
  opportunitiesDiscovered: number;
  duplicatesMerged: number;
  qualifiedMatches: number;
  status: "RUNNING" | "COMPLETED" | "FAILED";
  startedAt: string;
  completedAt: string | null;
}

export interface SourceStatusRecord {
  id: string;
  runId: string;
  sourceName: string;
  category: SourceCategory;
  status: SourceCoverageStatus;
  recordsFound: number;
  errorMessage: string;
  durationMs: number;
  checkedAt: string;
}

export interface RawDiscoveredJob {
  sourceName: string;
  sourceCategory: SourceCategory;
  sourceUrl: string;
  externalJobId?: string;
  companyName: string;
  companyDomain: string;
  careersUrl?: string;
  atsProvider?: string;
  atsBoardSlug?: string;
  title: string;
  location: string;
  workMode?: string;
  opportunityType?: "INTERNSHIP" | "FULL_TIME" | "FRESHER";
  isExploratoryStartup?: boolean;
  description?: string;
  requiredSkills?: string[];
  applyUrl: string;
  publicEmails?: string[];
}

export interface OutreachHandoffRecord {
  id: string;
  opportunityId: string;
  matchId: string | null;
  contactId: string | null;
  handoffStatus: "DRY_RUN_QUEUED" | "SENT" | "FAILED";
  targetEndpoint: string;
  payloadJson: Record<string, unknown>;
  handedOffAt: string;
}
