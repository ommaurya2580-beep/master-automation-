import {
  ActivityEvent,
  CopilotApplication,
  InternshipOpportunity,
  ManagedRepo,
  RoleResumeProfile,
  ServiceHealth,
  UserSession,
  VaultCredential,
} from "./types";

export const DEFAULT_USER_SESSION: UserSession = {
  email: "om.maurya@cadence.dev",
  name: "Om Maurya",
  role: "admin",
  jwtTokenPreview: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c3JfMDFq...9xK2",
  expiresIn: "23h 41m",
};

export const INITIAL_REPOS: ManagedRepo[] = [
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
    lastCommitAt: "Today, 09:04 IST",
    lastCommitSha: "a4f9c12",
    openIssuesDetected: 3,
    commitsThisWeek: 7,
    rules: [
      "Add O(n) space/time Big-O docblocks",
      "Replace brute-force nested loops with hash maps",
      "Add boundary edge-case unit assertions",
    ],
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
        { type: "context", lineNumberOld: 8, lineNumberNew: 9, content: '  throw new Error("No valid two-sum pair found");' },
        { type: "context", lineNumberOld: 9, lineNumberNew: 10, content: "}" },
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
    lastCommitAt: "Yesterday, 21:31 IST",
    lastCommitSha: "e92b710",
    openIssuesDetected: 2,
    commitsThisWeek: 5,
    rules: [
      "Detect missing useEffect cleanup functions",
      "Fix exhaustive-deps hook warnings",
      "Add aria-label accessibility attributes",
    ],
    latestPatch: {
      filePath: "src/hooks/useDebounce.ts",
      summary: "Clear pending timeout on unmount to prevent stale state updates",
      reason:
        "useEffect registered setTimeout without returning cleanup callback; can trigger memory leak when component unmounts mid-flight.",
      slmModel: "qwen2.5-coder:7b",
      status: "pr-opened",
      lines: [
        { type: "context", lineNumberOld: 6, lineNumberNew: 6, content: "  useEffect(() => {" },
        { type: "removed", lineNumberOld: 7, content: "    setTimeout(() => setDebounced(value), delayMs);" },
        { type: "added", lineNumberNew: 7, content: "    const timer = window.setTimeout(() => setDebounced(value), delayMs);" },
        { type: "added", lineNumberNew: 8, content: "    return () => window.clearTimeout(timer);" },
        { type: "context", lineNumberOld: 8, lineNumberNew: 9, content: "  }, [value, delayMs]);" },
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
    lastCommitAt: "Today, 18:02 IST",
    lastCommitSha: "71d04cc",
    openIssuesDetected: 1,
    commitsThisWeek: 4,
    rules: [
      "Replace var / loose equality (==) with strict === ",
      "Add JSDoc parameter annotations",
      "Keep README benchmark table synced",
    ],
    latestPatch: {
      filePath: "src/tokenBucket.js",
      summary: "Guard against negative refill delta when system clock skews",
      reason:
        "Math.max(0, elapsed) prevents negative token balance if monotonic drift occurs.",
      slmModel: "llama3.2:3b",
      status: "pushed",
      lines: [
        { type: "context", lineNumberOld: 14, lineNumberNew: 14, content: "  refill(now = Date.now()) {" },
        { type: "removed", lineNumberOld: 15, content: "    const elapsed = (now - this.lastRefill) / 1000;" },
        { type: "added", lineNumberNew: 15, content: "    const elapsed = Math.max(0, (now - this.lastRefill) / 1000);" },
        { type: "context", lineNumberOld: 16, lineNumberNew: 16, content: "    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.rate);" },
      ],
    },
  },
  {
    id: "repo-all",
    fullName: "om-maurya/system-design-notes",
    category: "fullstack",
    branch: "main",
    enabled: false,
    commitPolicy: "pr-review",
    maintenanceMode: "readme-only",
    scheduleCron: "0 22 * * 0",
    scheduleTimes: ["22:00"],
    lastCommitAt: "3 days ago",
    lastCommitSha: "3b08f19",
    openIssuesDetected: 4,
    commitsThisWeek: 1,
    rules: [
      "Audit broken markdown links",
      "Generate weekly summary changelog",
    ],
    latestPatch: {
      filePath: "distributed-locks/README.md",
      summary: "Fix relative anchor links and add Redis Redlock fencing token note",
      reason: "Found 2 broken section anchors during weekly all-repo sweep.",
      slmModel: "llama3.2:3b",
      status: "pending-review",
      lines: [
        { type: "context", lineNumberOld: 21, lineNumberNew: 21, content: "## Lease Expiration & Fencing" },
        { type: "removed", lineNumberOld: 22, content: "See [clock drift](#clock-drift-issue) for details." },
        { type: "added", lineNumberNew: 22, content: "See [clock drift](#clock-drift-and-monotonic-clocks) for details." },
      ],
    },
  },
];

export const INITIAL_ROLE_PROFILES: RoleResumeProfile[] = [
  {
    id: "role-fullstack",
    roleName: "Full-Stack Engineering Intern",
    keywords: ["Next.js", "TypeScript", "Node.js", "PostgreSQL", "Docker"],
    resumeFileName: "Om_Maurya_FullStack_Resume.pdf",
    resumeSizeKb: 142,
    resumeUpdatedAt: "Uploaded 2d ago",
    enabled: true,
  },
  {
    id: "role-backend",
    roleName: "Backend & AI Automation Intern",
    keywords: ["Python", "FastAPI", "SLM", "Redis", "Microservices", "JWT"],
    resumeFileName: "Om_Maurya_Backend_AI_Resume.pdf",
    resumeSizeKb: 158,
    resumeUpdatedAt: "Uploaded 2d ago",
    enabled: true,
  },
  {
    id: "role-frontend",
    roleName: "Frontend Developer Intern (React)",
    keywords: ["React", "TypeScript", "Tailwind CSS", "Design Systems"],
    resumeFileName: "Om_Maurya_Frontend_React_Resume.pdf",
    resumeSizeKb: 129,
    resumeUpdatedAt: "Uploaded yesterday",
    enabled: true,
  },
];

export const INITIAL_INTERNSHIPS: InternshipOpportunity[] = [
  {
    id: "job-101",
    role: "Full-Stack Engineering Intern (Next.js + Node)",
    company: "LinearStack Labs",
    location: "Bengaluru · Hybrid",
    stipend: "INR 35,000 / mo",
    source: "Startup Career",
    sourceUrl: "https://linearstack.dev/careers/fullstack-intern",
    matchedRoleId: "role-fullstack",
    attachedResumeName: "Om_Maurya_FullStack_Resume.pdf",
    matchScore: 94,
    postedAgo: "2h ago",
    techStack: ["Next.js", "TypeScript", "PostgreSQL", "Redis", "Docker"],
    recipientEmail: "talent@linearstack.dev",
    mailStatus: "queued",
    jdSummary:
      "Build customer-facing workflow dashboards in Next.js + TypeScript, design REST microservices with JWT auth, and optimize PostgreSQL queries.",
    tailoredResume: {
      headline: "Full-Stack Developer · Next.js, TypeScript & Microservices",
      targetSummary:
        "Computer Science undergraduate experienced in shipping TypeScript/Next.js interfaces, JWT-authenticated Node/FastAPI microservices, and Redis job queues.",
      highlightedSkills: ["TypeScript", "Next.js 16", "Node.js", "PostgreSQL", "Redis", "Docker"],
      featuredProjects: [
        {
          name: "Cadence Automation Platform",
          impact: "Built modular API Gateway with JWT auth, Redis cron workers, and local SLM code review.",
          stack: ["Next.js", "FastAPI", "PostgreSQL", "Redis"],
        },
        {
          name: "Node Rate Limiter Kit",
          impact: "Implemented token-bucket middleware handling 4k req/s with sub-2ms overhead.",
          stack: ["Node.js", "TypeScript", "Vitest"],
        },
      ],
      atsScore: 93,
    },
    emailDraft: {
      subject: "Application: Full-Stack Engineering Intern — Om Maurya (Next.js / TS)",
      body: `Hi LinearStack Engineering Team,

I noticed your opening for the Full-Stack Engineering Intern role on your startup careers page and wanted to share my profile directly.

Over the past few months, I have built production-style systems with Next.js, TypeScript, PostgreSQL, and Redis — including a microservices API Gateway with JWT authentication and an open-source token-bucket rate limiter.

I have attached my Full-Stack Resume (Om_Maurya_FullStack_Resume.pdf) tailored to this role. Would love 10 minutes to discuss how I can contribute to your upcoming sprint.

Best regards,
Om Maurya
github.com/om-maurya`,
    },
  },
  {
    id: "job-102",
    role: "Backend & AI Automation Intern",
    company: "Kinetix Cloud",
    location: "Remote · India",
    stipend: "INR 30,000 / mo",
    source: "Official Site",
    sourceUrl: "https://kinetixcloud.io/careers#backend-ai-intern",
    matchedRoleId: "role-backend",
    attachedResumeName: "Om_Maurya_Backend_AI_Resume.pdf",
    matchScore: 89,
    postedAgo: "5h ago",
    techStack: ["Python", "FastAPI", "SLM / Ollama", "PostgreSQL", "JWT"],
    recipientEmail: "careers@kinetixcloud.io",
    mailStatus: "sent",
    jdSummary:
      "Work on internal LLM/SLM pipelines, FastAPI microservices, structured JSON extraction, and automated email/document workflows.",
    tailoredResume: {
      headline: "Backend & Applied AI Intern · FastAPI, Python & SLM Pipelines",
      targetSummary:
        "Backend-focused developer building low-latency Python FastAPI services, local Ollama SLM routers, and automated document/PDF pipelines.",
      highlightedSkills: ["Python", "FastAPI", "Ollama / Qwen2.5", "PostgreSQL", "Docker", "JWT"],
      featuredProjects: [
        {
          name: "SLM Code & Document Router",
          impact: "Orchestrated Qwen2.5-Coder and Llama3.2 models behind a unified FastAPI inference gateway.",
          stack: ["Python", "FastAPI", "Ollama", "Docker"],
        },
      ],
      atsScore: 90,
    },
    emailDraft: {
      subject: "Backend & AI Automation Intern — Om Maurya (FastAPI / SLM)",
      body: `Hello Kinetix Cloud Team,

I saw your Backend & AI Automation Intern listing on your official careers portal. I recently built a multi-service SLM pipeline using FastAPI and local Ollama models (Qwen2.5-Coder & Llama 3.2) for automated code review and structured email generation.

Attached is my Backend & AI Resume (Om_Maurya_Backend_AI_Resume.pdf). Happy to walk through a live demo anytime this week.

Thanks,
Om Maurya`,
    },
  },
  {
    id: "job-103",
    role: "Frontend Developer Intern (React / Design Systems)",
    company: "CraftedUI Systems",
    location: "Remote",
    stipend: "INR 25,000 / mo",
    source: "Wellfound",
    sourceUrl: "https://wellfound.com/jobs/craftedui-frontend-intern",
    matchedRoleId: "role-frontend",
    attachedResumeName: "Om_Maurya_Frontend_React_Resume.pdf",
    matchScore: 86,
    postedAgo: "8h ago",
    techStack: ["React", "TypeScript", "Tailwind CSS", "Accessibility"],
    recipientEmail: "hiring@craftedui.com",
    mailStatus: "drafted",
    jdSummary:
      "Design accessible React component primitives, keyboard-first command palettes, and responsive data tables.",
    tailoredResume: {
      headline: "Frontend Engineer Intern · React, TypeScript & Design Systems",
      targetSummary:
        "Detail-oriented frontend developer focused on accessible React component primitives, keyboard navigation, and crisp data-dense dashboards.",
      highlightedSkills: ["React 19", "TypeScript", "Tailwind CSS", "WAI-ARIA", "Next.js"],
      featuredProjects: [
        {
          name: "React Design Primitives",
          impact: "Authored reusable hooks, accessible command menus, and diff viewers with zero runtime bloat.",
          stack: ["React", "TypeScript", "Tailwind CSS"],
        },
      ],
      atsScore: 88,
    },
    emailDraft: {
      subject: "Frontend Developer Intern (React / Design Systems) — Om Maurya",
      body: `Hi CraftedUI Team,

I am applying for the Frontend Developer Intern position. I enjoy building keyboard-first interfaces and accessible React primitives with strict TypeScript.

My Frontend React Resume (Om_Maurya_Frontend_React_Resume.pdf) is attached for review.

Regards,
Om Maurya`,
    },
  },
];

export const INITIAL_COPILOT_QUEUE: CopilotApplication[] = [
  {
    id: "app-201",
    platform: "linkedin-easy-apply",
    role: "Software Engineer Intern (Backend)",
    company: "Razorpay",
    location: "Bengaluru",
    stipend: "INR 45,000 / mo",
    matchScore: 91,
    status: "paused-captcha",
    pauseReason: "LinkedIn triggered a human verification checkpoint before Step 3 submission.",
    updatedAt: "14 mins ago",
    screeningQuestions: [
      {
        question: "How many months of experience do you have with Node.js / Python?",
        generatedAnswer: "12 months building production-grade APIs and microservices.",
      },
      {
        question: "Are you available for a 6-month full-time internship starting immediately?",
        generatedAnswer: "Yes, available immediately for a 6-month duration.",
      },
    ],
  },
  {
    id: "app-202",
    platform: "unstop-direct",
    role: "Full Stack Development Intern",
    company: "FinEdge Technologies",
    location: "Remote",
    stipend: "INR 28,000 / mo",
    matchScore: 88,
    status: "queued",
    updatedAt: "25 mins ago",
    screeningQuestions: [
      {
        question: "Share a link to your strongest GitHub repository.",
        generatedAnswer: "https://github.com/om-maurya/node-rate-limiter-kit",
      },
    ],
  },
  {
    id: "app-203",
    platform: "linkedin-easy-apply",
    role: "React.js Intern",
    company: "StackBlitz Partner Studio",
    location: "Remote",
    stipend: "INR 30,000 / mo",
    matchScore: 85,
    status: "submitted",
    updatedAt: "Today, 16:40 IST",
    screeningQuestions: [
      {
        question: "Notice period in days?",
        generatedAnswer: "0 days (Immediate joiner).",
      },
    ],
  },
  {
    id: "app-204",
    platform: "unstop-direct",
    role: "DevOps & Microservices Intern",
    company: "ScaleGrid India",
    location: "Pune · Hybrid",
    stipend: "INR 25,000 / mo",
    matchScore: 82,
    status: "queued",
    updatedAt: "1h ago",
    screeningQuestions: [
      {
        question: "Have you worked with Docker Compose and API Gateways?",
        generatedAnswer: "Yes — orchestrated multi-service Docker Compose stacks with JWT gateways.",
      },
    ],
  },
];

export const INITIAL_SERVICES: ServiceHealth[] = [
  { id: "svc-gw", name: "api-gateway", port: 8000, runtime: "Node / Fastify", status: "healthy", latencyMs: 11, uptime: "99.98%", queueDepth: 0 },
  { id: "svc-auth", name: "auth-vault-service", port: 8001, runtime: "Node / JWT + AES256", status: "healthy", latencyMs: 18, uptime: "99.99%", queueDepth: 0 },
  { id: "svc-git", name: "github-maintainer", port: 8002, runtime: "Python / FastAPI", status: "healthy", latencyMs: 42, uptime: "99.91%", queueDepth: 2 },
  { id: "svc-mail", name: "jobs-resume-mailer", port: 8003, runtime: "Python / WeasyPrint", status: "healthy", latencyMs: 64, uptime: "99.85%", queueDepth: 5 },
  { id: "svc-cop", name: "apply-copilot-runner", port: 8004, runtime: "Playwright Bridge", status: "degraded", latencyMs: 115, uptime: "98.40%", queueDepth: 3 },
  { id: "svc-slm", name: "ai-slm-router", port: 11434, runtime: "Ollama + Gemini Fallback", status: "healthy", latencyMs: 280, uptime: "99.70%", queueDepth: 1 },
];

export const INITIAL_ACTIVITY: ActivityEvent[] = [
  {
    id: "evt-1",
    timestamp: "19:14",
    module: "copilot",
    message: "Paused Easy Apply at Razorpay (CAPTCHA checkpoint)",
    detail: "Waiting for manual user check before submitting Step 3",
    status: "warning",
  },
  {
    id: "evt-2",
    timestamp: "18:02",
    module: "github",
    message: "Pushed fix to om-maurya/node-rate-limiter-kit (71d04cc)",
    detail: "Guarded token bucket refill against negative clock skew",
    status: "success",
  },
  {
    id: "evt-3",
    timestamp: "17:30",
    module: "mail",
    message: "Sent tailored resume & cold mail to Kinetix Cloud",
    detail: "ATS Score 90/100 · PDF attached via Gmail OAuth2",
    status: "success",
  },
  {
    id: "evt-4",
    timestamp: "16:40",
    module: "copilot",
    message: "Submitted LinkedIn Easy Apply for React.js Intern",
    detail: "StackBlitz Partner Studio · 1 screening question auto-filled",
    status: "info",
  },
  {
    id: "evt-5",
    timestamp: "09:04",
    module: "slm",
    message: "Qwen2.5-Coder generated Two Sum O(n) patch for review",
    detail: "om-maurya/leetcode-patterns-ts · 340 tokens · 1.2s",
    status: "info",
  },
];

export const INITIAL_CREDENTIALS: VaultCredential[] = [
  {
    id: "cred-gh",
    provider: "GitHub OAuth / PAT",
    label: "github.com/om-maurya",
    connected: true,
    maskedValue: "ghp_••••••••••••••••••••94Ka",
    lastVerified: "Today, 18:00 IST",
    scopes: ["repo", "workflow", "read:user"],
  },
  {
    id: "cred-gmail",
    provider: "Gmail API (OAuth2)",
    label: "om.maurya@gmail.com",
    connected: true,
    maskedValue: "ya29.a0AfH6SMC•••••••••••",
    lastVerified: "Today, 17:30 IST",
    scopes: ["gmail.send", "gmail.readonly"],
  },
  {
    id: "cred-li",
    provider: "LinkedIn Browser Bridge",
    label: "Local Playwright Profile",
    connected: true,
    maskedValue: "session_profile_chromium_01",
    lastVerified: "14 mins ago",
    scopes: ["easy-apply-copilot", "captcha-pause-guard"],
  },
  {
    id: "cred-unstop",
    provider: "Unstop Session Bridge",
    label: "Unstop Student Profile",
    connected: true,
    maskedValue: "unstop_sid_••••••••881b",
    lastVerified: "1h ago",
    scopes: ["internships.read", "assisted-apply"],
  },
];

export const ACTIVITY_SERIES_14D = [
  { day: "24", commits: 2, mails: 4, applies: 5 },
  { day: "25", commits: 3, mails: 6, applies: 4 },
  { day: "26", commits: 1, mails: 5, applies: 7 },
  { day: "27", commits: 4, mails: 8, applies: 6 },
  { day: "28", commits: 2, mails: 7, applies: 8 },
  { day: "29", commits: 3, mails: 9, applies: 5 },
  { day: "30", commits: 5, mails: 6, applies: 9 },
  { day: "01", commits: 2, mails: 10, applies: 7 },
  { day: "02", commits: 4, mails: 8, applies: 10 },
  { day: "03", commits: 3, mails: 11, applies: 8 },
  { day: "04", commits: 6, mails: 9, applies: 11 },
  { day: "05", commits: 4, mails: 12, applies: 9 },
  { day: "06", commits: 5, mails: 14, applies: 12 },
  { day: "07", commits: 3, mails: 12, applies: 8 },
];
