import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { ClientApproval, Report } from "./types.js";

export class ReportStore {
  private readonly reportsDir: string;
  private readonly screenshotsDir: string;
  private readonly memory = new Map<string, Report>();

  constructor(baseDir: string) {
    this.reportsDir = path.join(baseDir, "reports");
    this.screenshotsDir = path.join(baseDir, "screenshots");
    fs.mkdirSync(this.reportsDir, { recursive: true });
    fs.mkdirSync(this.screenshotsDir, { recursive: true });
  }

  generateId(): { id: string; proofCode: string } {
    const id = crypto.randomBytes(6).toString("hex");
    const proofCode = "SO-" + id.slice(0, 6).toUpperCase();
    return { id, proofCode };
  }

  private reportPath(id: string): string {
    if (!/^[a-zA-Z0-9_-]{4,40}$/.test(id)) {
      throw new Error("Invalid report id");
    }
    return path.join(this.reportsDir, `${id}.json`);
  }

  screenshotPath(id: string, variant: "desktop" | "mobile"): string {
    if (!/^[a-zA-Z0-9_-]{4,40}$/.test(id)) {
      throw new Error("Invalid report id");
    }
    return path.join(this.screenshotsDir, `${id}-${variant}.png`);
  }

  save(report: Report): void {
    this.memory.set(report.id, report);
    const target = this.reportPath(report.id);
    const tmp = target + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(report, null, 2), "utf8");
    fs.renameSync(tmp, target);
  }

  get(id: string): Report | null {
    if (!/^[a-zA-Z0-9_-]{4,40}$/.test(id)) return null;
    const cached = this.memory.get(id);
    if (cached) return cached;
    const target = this.reportPath(id);
    if (!fs.existsSync(target)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(target, "utf8")) as Report;
      this.memory.set(id, parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  saveScreenshot(id: string, variant: "desktop" | "mobile", buffer: Buffer): void {
    const target = this.screenshotPath(id, variant);
    const tmp = target + ".tmp";
    fs.writeFileSync(tmp, buffer);
    fs.renameSync(tmp, target);
  }

  hasScreenshot(id: string, variant: "desktop" | "mobile"): boolean {
    try {
      return fs.existsSync(this.screenshotPath(id, variant));
    } catch {
      return false;
    }
  }

  approve(id: string, approverName: string, note: string): Report | null {
    const report = this.get(id);
    if (!report || report.status !== "complete") return null;
    const approval: ClientApproval = {
      approverName: approverName.trim().slice(0, 120),
      note: note.trim().slice(0, 600),
      approvedAt: new Date().toISOString(),
    };
    report.approval = approval;
    this.save(report);
    return report;
  }
}
