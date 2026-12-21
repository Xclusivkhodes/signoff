import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ReportStore } from "../src/store.js";
import type { Report } from "../src/types.js";

test("ReportStore saves, reloads from disk, stores screenshots, and persists client sign-off", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "signoff-test-"));
  try {
    const store1 = new ReportStore(tmpDir);
    const { id, proofCode } = store1.generateId();
    const report: Report = {
      id,
      proofCode,
      status: "complete",
      verdict: "ready",
      verdictHeadline: "Ready for client handover",
      verdictSummary: "All checks passed.",
      url: "https://example.org/",
      finalUrl: "https://example.org/",
      clientName: "Test Client",
      preparedBy: "Felix",
      createdAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      errorMessage: null,
      progress: [],
      checklist: [],
      contactFindings: [],
      technical: null,
      screenshots: { desktop: true, mobile: true },
      approval: null,
    };

    store1.save(report);
    store1.saveScreenshot(id, "desktop", Buffer.from("PNGDATA"));
    assert.equal(store1.hasScreenshot(id, "desktop"), true);

    // Reload via fresh store instance (disk persistence)
    const store2 = new ReportStore(tmpDir);
    const loaded = store2.get(id);
    assert.ok(loaded);
    assert.equal(loaded.clientName, "Test Client");

    const approved = store2.approve(id, "Ama Mensah", "Approved for launch");
    assert.ok(approved?.approval);
    assert.equal(approved.approval.approverName, "Ama Mensah");

    const store3 = new ReportStore(tmpDir);
    assert.equal(store3.get(id)?.approval?.note, "Approved for launch");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
