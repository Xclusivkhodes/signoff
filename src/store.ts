import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { ClientApproval, Report } from "./types.js";

export type ScreenshotVariant = "desktop" | "mobile";

export interface StoredScreenshot {
  body: Buffer;
  contentType: string;
}

export function isValidReportId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{4,40}$/.test(id);
}

function contentTypeFor(buf: Buffer): string {
  // JPEG starts with FF D8 FF; everything else we store is PNG.
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  return "image/png";
}

async function streamToBuffer(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/**
 * Report persistence.
 *
 * - Local / Docker: JSON + screenshots on disk (./data by default).
 * - Vercel with a Blob store connected (BLOB_READ_WRITE_TOKEN set): report JSON,
 *   desktop/mobile screenshots and client sign-off JSON in Vercel Blob, so /r/:id
 *   keeps working across cold starts and instances.
 * - Vercel without Blob: /tmp (ephemeral — reports can disappear on cold start).
 */
export class ReportStore {
  readonly backend: "blob" | "disk";
  readonly ephemeral: boolean;
  private readonly reportsDir: string;
  private readonly screenshotsDir: string;
  private readonly memory = new Map<string, Report>();
  private blobAccess: "private" | "public" = "private";

  constructor(baseDir: string, opts: { useBlob?: boolean } = {}) {
    const useBlob = opts.useBlob ?? Boolean(process.env.BLOB_READ_WRITE_TOKEN);
    this.backend = useBlob ? "blob" : "disk";
    this.ephemeral = !useBlob && Boolean(process.env.VERCEL);
    this.reportsDir = path.join(baseDir, "reports");
    this.screenshotsDir = path.join(baseDir, "screenshots");
    try {
      fs.mkdirSync(this.reportsDir, { recursive: true });
      fs.mkdirSync(this.screenshotsDir, { recursive: true });
    } catch (err) {
      if (!useBlob) throw err;
    }
  }

  generateId(): { id: string; proofCode: string } {
    const id = crypto.randomBytes(6).toString("hex");
    const proofCode = "SO-" + id.slice(0, 6).toUpperCase();
    return { id, proofCode };
  }

  private reportPath(id: string): string {
    if (!isValidReportId(id)) throw new Error("Invalid report id");
    return path.join(this.reportsDir, id + ".json");
  }

  screenshotPath(id: string, variant: ScreenshotVariant, ext: "jpg" | "png" = "jpg"): string {
    if (!isValidReportId(id)) throw new Error("Invalid report id");
    return path.join(this.screenshotsDir, id + "-" + variant + "." + ext);
  }

  private blobKey(kind: "reports" | "screenshots" | "approvals", name: string): string {
    return "signoff/" + kind + "/" + name;
  }

  private async blobPut(key: string, body: Buffer | string, contentType: string): Promise<void> {
    const { put } = await import("@vercel/blob");
    const options = {
      contentType,
      addRandomSuffix: false,
      allowOverwrite: true,
      cacheControlMaxAge: 60,
    };
    try {
      await put(key, body, { ...options, access: this.blobAccess });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Store configured with the other access mode: switch once and retry.
      if (/access|private|public/i.test(msg)) {
        this.blobAccess = this.blobAccess === "private" ? "public" : "private";
        await put(key, body, { ...options, access: this.blobAccess });
        return;
      }
      throw err;
    }
  }

  private async blobGet(key: string): Promise<Buffer | null> {
    const { get } = await import("@vercel/blob");
    for (const access of [this.blobAccess, this.blobAccess === "private" ? "public" : "private"] as const) {
      try {
        const res = await get(key, { access, useCache: false });
        if (!res || res.statusCode !== 200 || !res.stream) continue;
        this.blobAccess = access;
        return await streamToBuffer(res.stream);
      } catch {
        // try the other access mode
      }
    }
    return null;
  }

  async save(report: Report): Promise<void> {
    this.memory.set(report.id, report);
    const json = JSON.stringify(report, null, 2);
    if (this.backend === "blob") {
      await this.blobPut(this.blobKey("reports", report.id + ".json"), json, "application/json");
      return;
    }
    const target = this.reportPath(report.id);
    const tmp = target + "." + process.pid + ".tmp";
    fs.writeFileSync(tmp, json, "utf8");
    fs.renameSync(tmp, target);
  }

  async get(id: string, opts: { fresh?: boolean } = {}): Promise<Report | null> {
    if (!isValidReportId(id)) return null;
    if (this.backend === "blob") {
      // Always read through on serverless: another instance may have updated it.
      const buf = await this.blobGet(this.blobKey("reports", id + ".json"));
      if (!buf) return null;
      try {
        const parsed = JSON.parse(buf.toString("utf8")) as Report;
        const approval = await this.readApproval(id);
        if (approval) parsed.approval = approval;
        this.memory.set(id, parsed);
        return parsed;
      } catch {
        return null;
      }
    }
    if (!opts.fresh) {
      const cached = this.memory.get(id);
      if (cached) return cached;
    }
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

  async saveScreenshot(id: string, variant: ScreenshotVariant, buffer: Buffer): Promise<void> {
    if (this.backend === "blob") {
      const ext = contentTypeFor(buffer) === "image/jpeg" ? "jpg" : "png";
      await this.blobPut(this.blobKey("screenshots", id + "-" + variant + "." + ext), buffer, contentTypeFor(buffer));
      return;
    }
    const ext = contentTypeFor(buffer) === "image/jpeg" ? "jpg" : "png";
    const target = this.screenshotPath(id, variant, ext);
    const tmp = target + "." + process.pid + ".tmp";
    fs.writeFileSync(tmp, buffer);
    fs.renameSync(tmp, target);
  }

  async getScreenshot(id: string, variant: ScreenshotVariant): Promise<StoredScreenshot | null> {
    if (!isValidReportId(id)) return null;
    if (this.backend === "blob") {
      for (const ext of ["jpg", "png"] as const) {
        const buf = await this.blobGet(this.blobKey("screenshots", id + "-" + variant + "." + ext));
        if (buf) return { body: buf, contentType: contentTypeFor(buf) };
      }
      return null;
    }
    for (const ext of ["jpg", "png"] as const) {
      const p = this.screenshotPath(id, variant, ext);
      if (fs.existsSync(p)) {
        const body = fs.readFileSync(p);
        return { body, contentType: contentTypeFor(body) };
      }
    }
    return null;
  }

  private async readApproval(id: string): Promise<ClientApproval | null> {
    const buf = await this.blobGet(this.blobKey("approvals", id + ".json"));
    if (!buf) return null;
    try {
      return JSON.parse(buf.toString("utf8")) as ClientApproval;
    } catch {
      return null;
    }
  }

  async approve(id: string, approverName: string, note: string): Promise<Report | null> {
    const report = await this.get(id, { fresh: true });
    if (!report || report.status !== "complete") return null;
    const approval: ClientApproval = {
      approverName: approverName.trim().slice(0, 120),
      note: note.trim().slice(0, 600),
      approvedAt: new Date().toISOString(),
    };
    report.approval = approval;
    if (this.backend === "blob") {
      // Separate object so a sign-off never races with report writes.
      await this.blobPut(this.blobKey("approvals", id + ".json"), JSON.stringify(approval, null, 2), "application/json");
    }
    await this.save(report);
    return report;
  }
}
