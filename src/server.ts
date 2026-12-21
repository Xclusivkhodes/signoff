import path from "node:path";
import fs from "node:fs";
import express, { type Request, type Response } from "express";
import { runHandoverCheck } from "./checker.js";
import { validatePublicUrl } from "./ssrf.js";
import { ReportStore } from "./store.js";
import type { ProgressStep, Report } from "./types.js";
import { isValidReportId } from "./store.js";
import { compareReports } from "./compare.js";
import { renderHomePage, renderNotFoundPage, renderReportPage } from "./views.js";

const PORT = Number(process.env.PORT || 7860);
const IS_VERCEL = Boolean(process.env.VERCEL);
const DATA_DIR =
  process.env.SIGNOFF_DATA_DIR ||
  (IS_VERCEL ? "/tmp/signoff-data" : path.resolve(process.cwd(), "data"));

function resolvePublicDir(): string {
  const candidates = [
    path.resolve(process.cwd(), "public"),
    path.resolve(process.cwd(), "..", "public"),
  ];
  return candidates.find((c) => fs.existsSync(c)) || candidates[0];
}
const PUBLIC_DIR = resolvePublicDir();
const MAX_CONCURRENT_CHECKS = Number(process.env.MAX_CONCURRENT_CHECKS || (IS_VERCEL ? 4 : 2));

export const store = new ReportStore(DATA_DIR);
const sseClients = new Map<string, Set<Response>>();
let activeChecks = 0;

// Simple in-memory IP rate limiter: max 12 checks per 15 minutes (per instance)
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
      res.write("data: " + payload + "\n\n");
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

function newReport(id: string, proofCode: string, url: string, clientName: string, preparedBy: string): Report {
  return {
    id,
    proofCode,
    status: "running",
    verdict: null,
    verdictHeadline: null,
    verdictSummary: null,
    url,
    finalUrl: null,
    clientName,
    preparedBy,
    createdAt: new Date().toISOString(),
    completedAt: null,
    errorMessage: null,
    progress: [{ phase: "queued", label: "Starting live browser check…", at: new Date().toISOString() }],
    checklist: [],
    contactFindings: [],
    forms: [],
    technical: null,
    screenshots: { desktop: false, mobile: false },
    approval: null,
  };
}

type StartResult =
  | { ok: true; report: Report }
  | { ok: false; status: number; error: string };

async function prepareReport(req: Request): Promise<StartResult> {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  if (isRateLimited(ip)) {
    return { ok: false, status: 429, error: "Too many checks from your address. Please wait a few minutes and try again." };
  }
  if (activeChecks >= MAX_CONCURRENT_CHECKS) {
    return {
      ok: false,
      status: 503,
      error: "Browser runner is currently busy with another live check. Please retry in 10 seconds.",
    };
  }
  const body = (req.body || {}) as { url?: string; clientName?: string; preparedBy?: string; previousReportId?: string; prev?: string };
  const validated = await validatePublicUrl(String(body.url || ""));
  if (!validated.ok) return { ok: false, status: 400, error: validated.reason };

  const { id, proofCode } = store.generateId();
  const report = newReport(
    id,
    proofCode,
    validated.url.toString(),
    String(body.clientName || "").trim().slice(0, 80),
    String(body.preparedBy || "").trim().slice(0, 80)
  );
  // v3: link a re-run to the proof sheet it came from (body.previousReportId / body.prev / ?prev=).
  const prevRaw = String(body.previousReportId || body.prev || req.query?.prev || "").trim();
  if (prevRaw && isValidReportId(prevRaw)) {
    const previous = await store.get(prevRaw);
    if (previous && previous.status === "complete") report.previousReportId = previous.id;
  }
  return { ok: true, report };
}

export function createApp() {
  const app = express();
  app.set("trust proxy", true);
  // Vercel pre-parses JSON bodies; only parse the stream when it has not.
  const jsonParser = express.json({ limit: "64kb" });
  app.use((req, res, next) => {
    if (req.body !== undefined && req.body !== null) return next();
    jsonParser(req, res, next);
  });
  // If a host forwards the rewritten function path, restore the original request path.
  app.use((req, _res, next) => {
    if (req.url === "/api/index" || req.url.startsWith("/api/index?")) {
      const original = String(req.headers["x-forwarded-uri"] || req.headers["x-invoke-path"] || "/");
      req.url = original.startsWith("/") ? original : "/";
    }
    next();
  });
  app.use("/public", express.static(PUBLIC_DIR, { maxAge: "1h" }));

  // v4 brand assets at their root URLs (favicon requests, OG crawlers).
  const brandAssets: Record<string, string> = {
    "/favicon.ico": "image/x-icon",
    "/icon.svg": "image/svg+xml",
    "/apple-touch-icon.png": "image/png",
    "/og-image.png": "image/png",
    "/logo-mark.svg": "image/svg+xml",
    "/logo-wordmark.svg": "image/svg+xml",
  };
  for (const [route, type] of Object.entries(brandAssets)) {
    app.get(route, (_req, res) => {
      res.type(type);
      res.setHeader("Cache-Control", "public, max-age=3600");
      res.sendFile(path.join(PUBLIC_DIR, route.slice(1)));
    });
  }

  const telemetryHtml = process.env.MERRYSHIPMAS_TELEMETRY_HTML || "";

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      service: "signoff",
      version: "4.0.0",
      activeChecks,
      storage: store.backend,
      storageEphemeral: store.ephemeral,
      runtime: IS_VERCEL ? "vercel" : "node",
    });
  });

  app.get(["/", "/home"], (_req, res) => {
    res.type("html").send(renderHomePage({ telemetryHtml }));
  });

  app.get("/r/:id", async (req, res) => {
    const report = await store.get(String(req.params.id));
    if (!report) {
      res.status(404).type("html").send(renderNotFoundPage({ telemetryHtml }));
      return;
    }
    const proto = String(req.get("x-forwarded-proto") || req.protocol).split(",")[0];
    const baseUrl = proto + "://" + req.get("host");
    // v3: re-run reports carry the proof sheet they were re-run from.
    let comparison = null;
    if (report.previousReportId && report.status === "complete") {
      const previous = await store.get(report.previousReportId);
      if (previous && previous.status === "complete") comparison = compareReports(previous, report);
    }
    res.setHeader("Cache-Control", "no-store");
    res.type("html").send(renderReportPage({ report, baseUrl, telemetryHtml, comparison }));
  });

  // Synchronous check: runs the full walkthrough inside this request and returns
  // the finished report as JSON. Reliable on serverless (no background work, no SSE).
  const syncCheck = async (req: Request, res: Response) => {
    const started = await prepareReport(req);
    if (!started.ok) {
      res.status(started.status).json({ error: started.error });
      return;
    }
    const { report } = started;
    activeChecks++;
    try {
      await store.save(report);
      await runHandoverCheck(report, store, () => {});
      await store.save(report);
    } finally {
      activeChecks = Math.max(0, activeChecks - 1);
    }
    if (report.status === "error") {
      res.status(422).json({
        id: report.id,
        status: report.status,
        error: report.errorMessage || "The browser check could not complete.",
        reportUrl: "/r/" + report.id,
      });
      return;
    }
    res.status(200).json({
      id: report.id,
      url: "/r/" + report.id,
      reportUrl: "/r/" + report.id,
      proofCode: report.proofCode,
      status: report.status,
      verdict: report.verdict,
      durationMs: report.technical?.durationMs ?? null,
      previousReportId: report.previousReportId ?? null,
    });
  };
  app.post("/api/check", syncCheck);

  // Legacy async check (background + SSE progress). Not used by the UI any more.
  app.post("/api/checks", async (req: Request, res: Response) => {
    if (IS_VERCEL) {
      // Background work is frozen after the response on serverless: run synchronously.
      await syncCheck(req, res);
      return;
    }
    const started = await prepareReport(req);
    if (!started.ok) {
      res.status(started.status).json({ error: started.error });
      return;
    }
    const { report } = started;
    await store.save(report);
    activeChecks++;

    void runHandoverCheck(report, store, (step) => {
      broadcastStep(report.id, step, report);
    }).finally(() => {
      activeChecks = Math.max(0, activeChecks - 1);
    });

    res.status(202).json({
      id: report.id,
      proofCode: report.proofCode,
      status: report.status,
      reportUrl: "/r/" + report.id,
    });
  });

  app.get("/api/checks/:id", async (req, res) => {
    const report = await store.get(String(req.params.id));
    if (!report) {
      res.status(404).json({ error: "Report not found." });
      return;
    }
    res.json(report);
  });

  app.get("/api/checks/:id/stream", async (req, res) => {
    const report = await store.get(String(req.params.id));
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
        "data: " +
          JSON.stringify({
            phase: latest.phase,
            label: latest.label,
            at: latest.at,
            status: report.status,
            errorMessage: report.errorMessage,
          }) +
          "\n\n"
      );
    }

    if (report.status === "complete" || report.status === "error" || IS_VERCEL) {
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

  app.post("/api/checks/:id/approve", async (req, res) => {
    const body = (req.body || {}) as { approverName?: string; note?: string };
    const approverName = String(body.approverName || "").trim();
    const note = String(body.note || "").trim();

    if (approverName.length < 2) {
      res.status(400).json({ error: "Please enter your name to sign off on this handover." });
      return;
    }

    const updated = await store.approve(String(req.params.id), approverName, note);
    if (!updated) {
      res.status(404).json({ error: "Completed report not found." });
      return;
    }
    res.json({ ok: true, approval: updated.approval });
  });

  app.get("/api/screenshots/:id/:variant", async (req, res) => {
    const id = String(req.params.id);
    const variant = String(req.params.variant);
    if (variant !== "desktop" && variant !== "mobile") {
      res.status(400).json({ error: "Invalid screenshot variant." });
      return;
    }
    const shot = await store.getScreenshot(id, variant);
    if (!shot) {
      res.status(404).json({ error: "Screenshot not found." });
      return;
    }
    res.setHeader("Content-Type", shot.contentType);
    res.setHeader("Cache-Control", "public, max-age=86400, immutable");
    res.send(shot.body);
  });

  return app;
}

export default createApp;
