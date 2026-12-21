import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ReportStore } from "../src/store.js";
import type { Report } from "../src/types.js";

function sample(id: string, proofCode: string): Report {
  return {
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
}

test("ReportStore saves, reloads from disk, stores JPEG screenshots, and persists client sign-off", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "signoff-test-"));
  try {
    const store1 = new ReportStore(tmpDir, { useBlob: false });
    assert.equal(store1.backend, "disk");
    const { id, proofCode } = store1.generateId();
    await store1.save(sample(id, proofCode));
    await store1.saveScreenshot(id, "desktop", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]));
    const shot = await store1.getScreenshot(id, "desktop");
    assert.ok(shot);
    assert.equal(shot.contentType, "image/jpeg");
    assert.equal(await store1.getScreenshot(id, "mobile"), null);

    const store2 = new ReportStore(tmpDir, { useBlob: false });
    const loaded = await store2.get(id);
    assert.ok(loaded);
    assert.equal(loaded.clientName, "Test Client");

    const approved = await store2.approve(id, "Ama Mensah", "Approved for launch");
    assert.ok(approved?.approval);
    assert.equal(approved.approval.approverName, "Ama Mensah");

    const store3 = new ReportStore(tmpDir, { useBlob: false });
    assert.equal((await store3.get(id))?.approval?.note, "Approved for launch");

    assert.equal(await store3.get("../../etc/passwd"), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("ReportStore still reads legacy PNG screenshots written by v1.0", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "signoff-test-"));
  try {
    const store = new ReportStore(tmpDir, { useBlob: false });
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    fs.writeFileSync(path.join(tmpDir, "screenshots", "abcdef123456-desktop.png"), png);
    const shot = await store.getScreenshot("abcdef123456", "desktop");
    assert.ok(shot);
    assert.equal(shot.contentType, "image/png");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
