import path from "node:path";
import fs from "node:fs";
import express, { type Request, type Response } from "express";
import { runHandoverCheck } from "./checker.js";
import { validatePublicUrl } from "./ssrf.js";
import { ReportStore } from "./store.js";
import type { ProgressStep, Report } from "./types.js";
import { renderHomePage, renderNotFoundPage, renderReportPage } from "./views.js";

const PORT = Number(process.env.PORT || 7860);
const DATA_DIR = process.env.SIGNOFF_DATA_DIR || path.resolve(process.cwd(), "data");
const PUBLIC_DIR = path.resolve(process.cwd(), "public");
const MAX_CONCURRENT_CHECKS = Number(process.env.MAX_CONCURRENT_CHECKS || 2);

const store = new ReportStore(DATA_DIR);
const sseClients = new Map<string, Set<Response>>();
let activeChecks = 0;

// Simple in-memory IP rate limiter: max 12 checks per 15 minutes
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX = 12;
const rateBuckets = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const prev = (rateBuckets.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (prev.length >= RATE_MAX) {
    rateBuckets.set(ip, prev);
    return true;
  }
  prev.push(now);
  rateBuckets.set(ip, prev);
  return false;
}

function broadcastStep(id: string, step: ProgressStep, report: Report) {
  const clients = sseClients.get(id);
  if (!clients || clients.size === 0) return;
  const payload = JSON.stringify({
    phase: step.phase,
    label: step.label,
    at: step.at,
    status: report.status,
    errorMessage: report.errorMessage,
  });
  for (const res of clients) {
    try {
      res.write(`data: ${payload}\n\n`);
      if (report.status === "complete" || report.status === "error") {
        res.end();
      }
    } catch {
      clients.delete(res);
    }
  }
  if (report.status === "complete" || report.status === "error") {
    sseClients.delete(id);
  }
}

export function createApp() {
  const app = express();
  app.set("trust proxy", true);
  app.use(express.json({ limit: "64kb" }));
  app.use("/public", express.static(PUBLIC_DIR, { maxAge: "1h" }));

  const telemetryHtml = process.env.MERRYSHIPMAS_TELEMETRY_HTML || "";

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      service: "signoff",
      version: "1.0.0",
      activeChecks,
    });
  });

  app.get("/", (_req, res) => {
    res.type("html").send(renderHomePage({ telemetryHtml }));
  });

  app.get("/r/:id", (req, res) => {
    const report = store.get(req.params.id);
    if (!report) {
      res.status(404).type("html").send(renderNotFoundPage({ telemetryHtml }));
      return;
    }
    const baseUrl = `${req.protocol}://${req.get("host")}`;
    res.type("html").send(renderReportPage({ report, baseUrl, telemetryHtml }));
  });

  app.post("/api/checks", async (req: Request, res: Response) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    if (isRateLimited(ip)) {
      res.status(429).json({ error: "Too many checks from your address. Please wait a few minutes and try again." });
      return;
    }

    if (activeChecks >= MAX_CONCURRENT_CHECKS) {
      res.status(503).json({
        error: "Browser runner is currently busy with another live check. Please retry in 10 seconds.",
      });
      return;
    }

    const body = (req.body || {}) as { url?: string; clientName?: string; preparedBy?: string };
    const validated = await validatePublicUrl(String(body.url || ""));
    if (!validated.ok) {
      res.status(400).json({ error: validated.reason });
      return;
    }

    const { id, proofCode } = store.generateId();
    const clientName = String(body.clientName || "").trim().slice(0, 80);
    const preparedBy = String(body.preparedBy || "").trim().slice(0, 80);

    const report: Report = {
      id,
      proofCode,
      status: "running",
      verdict: null,
      verdictHeadline: null,
      verdictSummary: null,
      url: validated.url.toString(),
      finalUrl: null,
      clientName,
      preparedBy,
      createdAt: new Date().toISOString(),
      completedAt: null,
      errorMessage: null,
      progress: [{ phase: "queued", label: "Starting live browser check…", at: new Date().toISOString() }],
      checklist: [],
      contactFindings: [],
      technical: null,
      screenshots: { desktop: false, mobile: false },
      approval: null,
    };

    store.save(report);
    activeChecks++;

    // Launch walkthrough asynchronously so SSE/polling can track live steps
    void runHandoverCheck(report, store, (step) => {
      broadcastStep(id, step, report);
    }).finally(() => {
      activeChecks = Math.max(0, activeChecks - 1);
    });

    res.status(202).json({
      id: report.id,
      proofCode: report.proofCode,
      status: report.status,
      reportUrl: `/r/${report.id}`,
    });
  });

  app.get("/api/checks/:id", (req, res) => {
    const report = store.get(req.params.id);
    if (!report) {
      res.status(404).json({ error: "Report not found." });
      return;
    }
    res.json(report);
  });

  app.get("/api/checks/:id/stream", (req, res) => {
    const report = store.get(req.params.id);
    if (!report) {
      res.status(404).json({ error: "Report not found." });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const latest = report.progress[report.progress.length - 1];
    if (latest) {
      res.write(
        `data: ${JSON.stringify({
          phase: latest.phase,
          label: latest.label,
          at: latest.at,
          status: report.status,
          errorMessage: report.errorMessage,
        })}\n\n`
      );
    }

    if (report.status === "complete" || report.status === "error") {
      res.end();
      return;
    }

    let set = sseClients.get(report.id);
    if (!set) {
      set = new Set();
      sseClients.set(report.id, set);
    }
    set.add(res);

    req.on("close", () => {
      set?.delete(res);
    });
  });

  app.post("/api/checks/:id/approve", (req, res) => {
    const body = (req.body || {}) as { approverName?: string; note?: string };
    const approverName = String(body.approverName || "").trim();
    const note = String(body.note || "").trim();

    if (approverName.length < 2) {
      res.status(400).json({ error: "Please enter your name to sign off on this handover." });
      return;
    }

    const updated = store.approve(req.params.id, approverName, note);
    if (!updated) {
      res.status(404).json({ error: "Completed report not found." });
      return;
    }
    res.json({ ok: true, approval: updated.approval });
  });

  app.get("/api/screenshots/:id/:variant", (req, res) => {
    const { id, variant } = req.params;
    if (variant !== "desktop" && variant !== "mobile") {
      res.status(400).json({ error: "Invalid screenshot variant." });
      return;
    }
    if (!store.hasScreenshot(id, variant)) {
      res.status(404).json({ error: "Screenshot not found." });
      return;
    }
    const filePath = store.screenshotPath(id, variant);
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "public, max-age=86400");
    fs.createReadStream(filePath).pipe(res);
  });

  return app;
}

if (process.env.SIGNOFF_NO_LISTEN !== "1") {
  const app = createApp();
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Signoff listening on http://0.0.0.0:${PORT}`);
  });
}
