import fs from "node:fs";
import path from "node:path";

export type CopilotPlatform = "linkedin-easy-apply" | "unstop-direct";
export type CopilotStatus =
  | "queued"
  | "applying"
  | "paused-captcha"
  | "submitted"
  | "skipped";

export interface CopilotRecord {
  id: string;
  userId: string;
  platform: CopilotPlatform;
  role: string;
  company: string;
  location: string;
  stipend: string;
  matchScore: number;
  status: CopilotStatus;
  pauseReason?: string;
  updatedAt: string;
  screeningQuestions: {
    question: string;
    generatedAnswer: string;
  }[];
}

const DEFAULT_APPS: Omit<CopilotRecord, "userId">[] = [
  {
    id: "app-201",
    platform: "linkedin-easy-apply",
    role: "Software Engineer Intern (Backend)",
    company: "Razorpay",
    location: "Bengaluru",
    stipend: "INR 45,000 / mo",
    matchScore: 91,
    status: "paused-captcha",
    pauseReason:
      "LinkedIn triggered a human verification checkpoint before Step 3 submission.",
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
        generatedAnswer: "https://github.com/ommaurya2580-beep/master-automation-",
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
        generatedAnswer:
          "Yes — orchestrated multi-service Docker Compose stacks with JWT gateways.",
      },
    ],
  },
];

export class CopilotStore {
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (!fs.existsSync(this.filePath)) {
      fs.writeFileSync(
        this.filePath,
        JSON.stringify({ applications: [] }, null, 2),
        "utf8"
      );
    }
  }

  private read(): { applications: CopilotRecord[] } {
    return JSON.parse(fs.readFileSync(this.filePath, "utf8")) as {
      applications: CopilotRecord[];
    };
  }

  private write(data: { applications: CopilotRecord[] }): void {
    fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), "utf8");
  }

  listForUser(userId: string): CopilotRecord[] {
    const data = this.read();
    let list = data.applications.filter((a) => a.userId === userId);
    if (list.length === 0) {
      list = DEFAULT_APPS.map((a) => ({ ...a, userId }));
      data.applications.push(...list);
      this.write(data);
    }
    return list;
  }

  addForUser(record: CopilotRecord): CopilotRecord {
    const data = this.read();
    data.applications.unshift(record);
    this.write(data);
    return record;
  }

  updateForUser(
    userId: string,
    appId: string,
    patch: Partial<CopilotRecord>
  ): CopilotRecord | null {
    this.listForUser(userId);
    const data = this.read();
    const idx = data.applications.findIndex(
      (a) => a.id === appId && a.userId === userId
    );
    if (idx < 0) return null;
    data.applications[idx] = { ...data.applications[idx], ...patch };
    this.write(data);
    return data.applications[idx];
  }
}
