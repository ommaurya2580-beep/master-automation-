import fs from "node:fs";
import path from "node:path";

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

export interface ManagedRepoRecord {
  id: string;
  userId: string;
  fullName: string;
  category: "leetcode" | "javascript" | "react" | "fullstack";
  branch: string;
  enabled: boolean;
  commitPolicy: "pr-review" | "direct-commit";
  maintenanceMode: MaintenanceMode;
  customPrompt?: string;
  minCommitsPerRun?: number;
  maxCommitsPerRun?: number;
  lastAutoSlot?: string;
  updatedAt?: string;
  scheduleCron: string;
  scheduleTimes: string[];
  scheduleTzOffset: number;
  lastCommitAt: string;
  lastCommitSha: string;
  openIssuesDetected: number;
  commitsThisWeek: number;
  rules: string[];
  sampleSource: string;
  latestPatch: {
    filePath: string;
    summary: string;
    reason: string;
    slmModel: string;
    status: "pending-review" | "pushed" | "pr-opened";
    patchedContent?: string;
    remoteSha?: string;
    prUrl?: string;
    lines: DiffLine[];
  };
}

export interface AutomationRunRecord {
  id: string;
  userId: string;
  repoId: string;
  repoFullName: string;
  triggerSource: "scheduled-cron" | "browser-scheduler" | "manual-scan" | "manual-approve";
  scheduledSlot: string;
  maintenanceMode: MaintenanceMode;
  filePath: string;
  commitPolicy: "pr-review" | "direct-commit";
  status: "pushed" | "pr-opened" | "skipped" | "error";
  commitSha: string;
  prUrl: string;
  summary: string;
  errorMessage: string;
  createdAt: string;
}

const DEFAULT_REPOS: Omit<ManagedRepoRecord, "userId">[] = [
  {
    id: "repo-leetcode",
    fullName: "om-maurya/leetcode-patterns-ts",
    category: "leetcode",
    branch: "main",
    enabled: true,
    commitPolicy: "direct-commit",
    maintenanceMode: "replace-fix",
    scheduleCron: "0 9 * * *",
    scheduleTimes: ["09:00"],
    scheduleTzOffset: -330,
    lastCommitAt: "Today, 09:04 IST",
    lastCommitSha: "a4f9c12",
    openIssuesDetected: 3,
    commitsThisWeek: 7,
    rules: [
      "Add O(n) space/time Big-O docblocks",
      "Replace brute-force nested loops with hash maps",
      "Add boundary edge-case unit assertions",
    ],
    sampleSource: `export function twoSum(nums: number[], target: number): [number, number] {
  for (let i = 0; i < nums.length; i++) {
    for (let j = i + 1; j < nums.length; j++) {
      if (nums[i] + nums[j] === target) return [i, j];
    }
  }
  throw new Error("No valid two-sum pair found");
}`,
    latestPatch: {
      filePath: "arrays/001-two-sum.ts",
      summary: "Optimize lookup from O(n^2) nested scan to single-pass Map",
      reason:
        "Detected nested loop pattern in twoSum(); single-pass hash lookup reduces runtime from 84ms to 2ms on large inputs.",
      slmModel: "qwen2.5-coder:7b",
      status: "pending-review",
      lines: [
        { type: "context", lineNumberOld: 1, lineNumberNew: 1, content: "// Time: O(n) | Space: O(n)" },
        { type: "context", lineNumberOld: 2, lineNumberNew: 2, content: "export function twoSum(nums: number[], target: number): [number, number] {" },
        { type: "removed", lineNumberOld: 3, content: "  for (let i = 0; i < nums.length; i++) {" },
        { type: "removed", lineNumberOld: 4, content: "    for (let j = i + 1; j < nums.length; j++) {" },
        { type: "removed", lineNumberOld: 5, content: "      if (nums[i] + nums[j] === target) return [i, j];" },
        { type: "removed", lineNumberOld: 6, content: "    }" },
        { type: "removed", lineNumberOld: 7, content: "  }" },
        { type: "added", lineNumberNew: 3, content: "  const seen = new Map<number, number>();" },
        { type: "added", lineNumberNew: 4, content: "  for (let i = 0; i < nums.length; i++) {" },
        { type: "added", lineNumberNew: 5, content: "    const complement = target - nums[i];" },
        { type: "added", lineNumberNew: 6, content: "    if (seen.has(complement)) return [seen.get(complement)!, i];" },
        { type: "added", lineNumberNew: 7, content: "    seen.set(nums[i], i);" },
        { type: "added", lineNumberNew: 8, content: "  }" },
      ],
    },
  },
  {
    id: "repo-react",
    fullName: "om-maurya/react-design-primitives",
    category: "react",
    branch: "main",
    enabled: true,
    commitPolicy: "pr-review",
    maintenanceMode: "inline-comments",
    scheduleCron: "30 21 * * *",
    scheduleTimes: ["21:30"],
    scheduleTzOffset: -330,
    lastCommitAt: "Yesterday, 21:31 IST",
    lastCommitSha: "e92b710",
    openIssuesDetected: 2,
    commitsThisWeek: 5,
    rules: [
      "Detect missing useEffect cleanup functions",
      "Fix exhaustive-deps hook warnings",
      "Add aria-label accessibility attributes",
    ],
    sampleSource: `  useEffect(() => {
    setTimeout(() => setDebounced(value), delayMs);
  }, [value, delayMs]);`,
    latestPatch: {
      filePath: "src/hooks/useDebounce.ts",
      summary: "Clear pending timeout on unmount to prevent stale state updates",
      reason:
        "useEffect registered setTimeout without returning cleanup callback; can trigger memory leak when component unmounts mid-flight.",
      slmModel: "qwen2.5-coder:7b",
      status: "pr-opened",
      lines: [
        { type: "context", lineNumberOld: 1, lineNumberNew: 1, content: "  useEffect(() => {" },
        { type: "removed", lineNumberOld: 2, content: "    setTimeout(() => setDebounced(value), delayMs);" },
        { type: "added", lineNumberNew: 2, content: "    const timer = window.setTimeout(() => setDebounced(value), delayMs);" },
        { type: "added", lineNumberNew: 3, content: "    return () => window.clearTimeout(timer);" },
        { type: "context", lineNumberOld: 3, lineNumberNew: 4, content: "  }, [value, delayMs]);" },
      ],
    },
  },
  {
    id: "repo-js",
    fullName: "om-maurya/node-rate-limiter-kit",
    category: "javascript",
    branch: "develop",
    enabled: true,
    commitPolicy: "direct-commit",
    maintenanceMode: "comment-replacement",
    scheduleCron: "0 18 * * *",
    scheduleTimes: ["18:00"],
    scheduleTzOffset: -330,
    lastCommitAt: "Today, 18:02 IST",
    lastCommitSha: "71d04cc",
    openIssuesDetected: 1,
    commitsThisWeek: 4,
    rules: [
      "Replace var / loose equality (==) with strict ===",
      "Add JSDoc parameter annotations",
      "Keep README benchmark table synced",
    ],
    sampleSource: `  refill(now = Date.now()) {
    const elapsed = (now - this.lastRefill) / 1000;
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.rate);
  }`,
    latestPatch: {
      filePath: "src/tokenBucket.js",
      summary: "Guard against negative refill delta when system clock skews",
      reason:
        "Math.max(0, elapsed) prevents negative token balance if monotonic drift occurs.",
      slmModel: "llama3.2:3b",
      status: "pushed",
      lines: [
        { type: "context", lineNumberOld: 1, lineNumberNew: 1, content: "  refill(now = Date.now()) {" },
        { type: "removed", lineNumberOld: 2, content: "    const elapsed = (now - this.lastRefill) / 1000;" },
        { type: "added", lineNumberNew: 2, content: "    const elapsed = Math.max(0, (now - this.lastRefill) / 1000);" },
        { type: "context", lineNumberOld: 3, lineNumberNew: 3, content: "    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.rate);" },
      ],
    },
  },
  {
    id: "repo-all",
    fullName: "ommaurya2580-beep/master-automation-",
    category: "fullstack",
    branch: "main",
    enabled: true,
    commitPolicy: "pr-review",
    maintenanceMode: "readme-only",
    scheduleCron: "0 22 * * *",
    scheduleTimes: ["22:00"],
    scheduleTzOffset: -330,
    lastCommitAt: "Connected",
    lastCommitSha: "fb00db0",
    openIssuesDetected: 1,
    commitsThisWeek: 1,
    rules: [
      "Audit broken markdown links",
      "Check module hygiene headers across services",
    ],
    sampleSource: `## Lease Expiration & Fencing
See [clock drift](#clock-drift-issue) for details.`,
    latestPatch: {
      filePath: "README.md",
      summary: "Fix relative anchor links and add service overview note",
      reason: "Found broken section anchor during repository sweep.",
      slmModel: "llama3.2:3b",
      status: "pending-review",
      lines: [
        { type: "context", lineNumberOld: 1, lineNumberNew: 1, content: "## Lease Expiration & Fencing" },
        { type: "removed", lineNumberOld: 2, content: "See [clock drift](#clock-drift-issue) for details." },
        { type: "added", lineNumberNew: 2, content: "See [clock drift](#clock-drift-and-monotonic-clocks) for details." },
      ],
    },
  },
];

export class RepoStore {
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (!fs.existsSync(this.filePath)) {
      fs.writeFileSync(this.filePath, JSON.stringify({ repos: [] }, null, 2));
    }
  }

  private read(): { repos: ManagedRepoRecord[]; runs?: AutomationRunRecord[] } {
    return JSON.parse(fs.readFileSync(this.filePath, "utf8")) as {
      repos: ManagedRepoRecord[];
      runs?: AutomationRunRecord[];
    };
  }

  private write(data: { repos: ManagedRepoRecord[]; runs?: AutomationRunRecord[] }): void {
    fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), "utf8");
  }

  listAllEnabledRepos(): ManagedRepoRecord[] {
    return this.read().repos.filter((r) => r.enabled);
  }

  listForUser(userId: string): ManagedRepoRecord[] {
    const data = this.read();
    let userRepos = data.repos.filter((r) => r.userId === userId);
    if (userRepos.length === 0) {
      userRepos = DEFAULT_REPOS.map((r) => ({ ...r, userId }));
      data.repos.push(...userRepos);
      this.write(data);
    }
    return userRepos;
  }

  findById(userId: string, repoId: string): ManagedRepoRecord | undefined {
    return this.listForUser(userId).find((r) => r.id === repoId);
  }

  addRepo(repo: ManagedRepoRecord): ManagedRepoRecord {
    const data = this.read();
    data.repos.unshift(repo);
    this.write(data);
    return repo;
  }

  deleteRepo(userId: string, repoId: string): boolean {
    const data = this.read();
    const before = data.repos.length;
    data.repos = data.repos.filter(
      (r) => !(r.id === repoId && r.userId === userId)
    );
    if (data.repos.length === before) return false;
    this.write(data);
    return true;
  }

  updateRepo(
    userId: string,
    repoId: string,
    patch: Partial<ManagedRepoRecord>
  ): ManagedRepoRecord | null {
    const data = this.read();
    const idx = data.repos.findIndex(
      (r) => r.id === repoId && r.userId === userId
    );
    if (idx < 0) return null;
    data.repos[idx] = {
      ...data.repos[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.write(data);
    return data.repos[idx];
  }

  claimAutoSlot(userId: string, repoId: string, slotKey: string): boolean {
    if (!slotKey) return true;
    const data = this.read();
    const idx = data.repos.findIndex(
      (r) => r.id === repoId && r.userId === userId
    );
    if (idx < 0 || data.repos[idx].lastAutoSlot === slotKey) return false;
    data.repos[idx] = {
      ...data.repos[idx],
      lastAutoSlot: slotKey,
      updatedAt: new Date().toISOString(),
    };
    this.write(data);
    return true;
  }

  enableAllForUser(userId: string): ManagedRepoRecord[] {
    const data = this.read();
    this.listForUser(userId);
    const refreshed = this.read();
    refreshed.repos = refreshed.repos.map((r) =>
      r.userId === userId ? { ...r, enabled: true } : r
    );
    this.write(refreshed);
    return refreshed.repos.filter((r) => r.userId === userId);
  }

  bulkUpdateForUser(
    userId: string,
    patch: Partial<
      Pick<
        ManagedRepoRecord,
        | "enabled"
        | "commitPolicy"
        | "maintenanceMode"
        | "customPrompt"
        | "minCommitsPerRun"
        | "maxCommitsPerRun"
        | "lastAutoSlot"
        | "scheduleTimes"
        | "scheduleTzOffset"
        | "scheduleCron"
      >
    >
  ): ManagedRepoRecord[] {
    this.listForUser(userId);
    const refreshed = this.read();
    const nowIso = new Date().toISOString();
    refreshed.repos = refreshed.repos.map((r) =>
      r.userId === userId ? { ...r, ...patch, updatedAt: nowIso } : r
    );
    this.write(refreshed);
    return refreshed.repos.filter((r) => r.userId === userId);
  }

  insertRun(run: Omit<AutomationRunRecord, "createdAt">): AutomationRunRecord {
    const data = this.read();
    const created: AutomationRunRecord = {
      ...run,
      createdAt: new Date().toISOString(),
    };
    const nextRuns = [created, ...(data.runs || [])].slice(0, 200);
    this.write({ ...data, runs: nextRuns });
    return created;
  }

  listRunsForUser(userId: string, limit = 30): AutomationRunRecord[] {
    return (this.read().runs || [])
      .filter((r) => r.userId === userId)
      .slice(0, limit);
  }
}
