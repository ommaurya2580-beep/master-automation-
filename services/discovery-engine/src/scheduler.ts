import { DISCOVERY_CONFIG } from "./config.js";

export function getIstClock(now = new Date()): {
  dateStr: string;
  hhmm: string;
  minutesNow: number;
} {
  const ist = new Date(now.getTime() + 5.5 * 60 * 60_000);
  const yyyy = ist.getUTCFullYear();
  const mm = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(ist.getUTCDate()).padStart(2, "0");
  const hh = String(ist.getUTCHours()).padStart(2, "0");
  const min = String(ist.getUTCMinutes()).padStart(2, "0");
  return {
    dateStr: `${yyyy}-${mm}-${dd}`,
    hhmm: `${hh}:${min}`,
    minutesNow: ist.getUTCHours() * 60 + ist.getUTCMinutes(),
  };
}

export class DiscoveryScheduler {
  private timesIst: string[];
  private enabled: boolean;
  private firedSlots = new Set<string>();
  private running = false;
  private timer: NodeJS.Timeout | null = null;
  private onDueRun: (slotKey: string) => Promise<void>;

  constructor(options: {
    enabled?: boolean;
    timesIst?: string[];
    onDueRun: (slotKey: string) => Promise<void>;
  }) {
    this.enabled = options.enabled ?? DISCOVERY_CONFIG.schedulerEnabled;
    this.timesIst =
      options.timesIst && options.timesIst.length > 0
        ? options.timesIst
        : DISCOVERY_CONFIG.defaultScheduleTimesIst;
    this.onDueRun = options.onDueRun;
  }

  getStatus() {
    return {
      enabled: this.enabled,
      timesIst: this.timesIst,
      running: this.running,
      firedSlotsCount: this.firedSlots.size,
      istNow: getIstClock(),
    };
  }

  updateConfig(input: { enabled?: boolean; timesIst?: string[] }) {
    if (typeof input.enabled === "boolean") this.enabled = input.enabled;
    if (Array.isArray(input.timesIst) && input.timesIst.length > 0) {
      this.timesIst = input.timesIst.filter((t) => /^\d{2}:\d{2}$/.test(t)).slice(0, 12);
    }
    return this.getStatus();
  }

  async tick(now = new Date()): Promise<{ triggered: boolean; slotKey?: string }> {
    if (!this.enabled || this.running) return { triggered: false };
    const { dateStr, minutesNow } = getIstClock(now);
    for (const t of this.timesIst) {
      const [hStr, mStr] = t.split(":");
      const targetMins = Number(hStr) * 60 + Number(mStr);
      const diff = minutesNow - targetMins;
      if (diff >= 0 && diff <= 15) {
        const slotKey = `${dateStr} ${t}`;
        if (!this.firedSlots.has(slotKey)) {
          this.firedSlots.add(slotKey);
          this.running = true;
          try {
            await this.onDueRun(slotKey);
          } finally {
            this.running = false;
          }
          return { triggered: true, slotKey };
        }
      }
    }
    return { triggered: false };
  }

  start(intervalMs = 60_000) {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick().catch(() => {});
    }, intervalMs);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
