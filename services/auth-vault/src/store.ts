import fs from "node:fs";
import path from "node:path";
import {
  type EncryptedBlob,
  encryptSecret,
  hashPassword,
  maskSecret,
} from "./crypto.js";

export interface StoredUser {
  id: string;
  email: string;
  name: string;
  role: string;
  passwordHash: string;
  createdAt: string;
}

export interface StoredCredential {
  id: string;
  userId: string;
  provider: string;
  label: string;
  connected: boolean;
  maskedValue: string;
  lastVerified: string;
  scopes: string[];
  encryptedSecret: EncryptedBlob;
}

export interface VaultDatabase {
  users: StoredUser[];
  credentials: StoredCredential[];
}

export class VaultStore {
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.ensureSeeded();
  }

  private ensureSeeded(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (fs.existsSync(this.filePath)) return;

    const demoUserId = "usr_01_om_maurya";
    const initialDb: VaultDatabase = {
      users: [
        {
          id: demoUserId,
          email: "om.maurya@cadence.dev",
          name: "Om Maurya",
          role: "admin",
          passwordHash: hashPassword("cadence123"),
          createdAt: new Date().toISOString(),
        },
      ],
      credentials: [
        {
          id: "cred-gh",
          userId: demoUserId,
          provider: "GitHub OAuth / PAT",
          label: "github.com/om-maurya",
          connected: false,
          maskedValue: maskSecret("not_configured"),
          lastVerified: "Not configured yet",
          scopes: ["repo", "workflow", "read:user"],
          encryptedSecret: encryptSecret("not_configured"),
        },
        {
          id: "cred-gmail",
          userId: demoUserId,
          provider: "Gmail API (OAuth2)",
          label: "om.maurya@gmail.com",
          connected: false,
          maskedValue: maskSecret("not_configured"),
          lastVerified: "Not configured yet",
          scopes: ["gmail.send", "gmail.readonly"],
          encryptedSecret: encryptSecret("not_configured"),
        },
        {
          id: "cred-li",
          userId: demoUserId,
          provider: "LinkedIn Browser Bridge",
          label: "Local Playwright Profile",
          connected: false,
          maskedValue: maskSecret("not_configured"),
          lastVerified: "Not configured yet",
          scopes: ["easy-apply-copilot", "captcha-pause-guard"],
          encryptedSecret: encryptSecret("not_configured"),
        },
        {
          id: "cred-unstop",
          userId: demoUserId,
          provider: "Unstop Session Bridge",
          label: "Unstop Student Profile",
          connected: false,
          maskedValue: maskSecret("not_configured"),
          lastVerified: "Not configured yet",
          scopes: ["internships.read", "assisted-apply"],
          encryptedSecret: encryptSecret("not_configured"),
        },
      ],
    };

    fs.writeFileSync(this.filePath, JSON.stringify(initialDb, null, 2), "utf8");
  }

  private read(): VaultDatabase {
    const raw = fs.readFileSync(this.filePath, "utf8");
    return JSON.parse(raw) as VaultDatabase;
  }

  private write(db: VaultDatabase): void {
    fs.writeFileSync(this.filePath, JSON.stringify(db, null, 2), "utf8");
  }

  findUserByEmail(email: string): StoredUser | undefined {
    const db = this.read();
    return db.users.find((u) => u.email.toLowerCase() === email.toLowerCase());
  }

  findUserById(id: string): StoredUser | undefined {
    const db = this.read();
    return db.users.find((u) => u.id === id);
  }

  listUserIds(): string[] {
    const db = this.read();
    return db.users.map((u) => u.id);
  }

  createUser(user: StoredUser): StoredUser {
    const db = this.read();
    db.users.push(user);
    this.write(db);
    return user;
  }

  listCredentials(userId: string): Omit<StoredCredential, "encryptedSecret">[] {
    const db = this.read();
    return db.credentials
      .filter((c) => c.userId === userId)
      .map(({ encryptedSecret: _omit, ...publicFields }) => publicFields);
  }

  upsertCredential(cred: StoredCredential): Omit<StoredCredential, "encryptedSecret"> {
    const db = this.read();
    const idx = db.credentials.findIndex(
      (c) => c.id === cred.id && c.userId === cred.userId
    );
    if (idx >= 0) {
      db.credentials[idx] = cred;
    } else {
      db.credentials.push(cred);
    }
    this.write(db);
    const { encryptedSecret: _omit, ...publicFields } = cred;
    return publicFields;
  }

  disconnectCredential(userId: string, credId: string): boolean {
    const db = this.read();
    const target = db.credentials.find(
      (c) => c.id === credId && c.userId === userId
    );
    if (!target) return false;
    target.connected = false;
    target.lastVerified = "Disconnected";
    this.write(db);
    return true;
  }

  findRawCredential(userId: string, credId: string): StoredCredential | undefined {
    const db = this.read();
    return db.credentials.find((c) => c.id === credId && c.userId === userId);
  }
}
