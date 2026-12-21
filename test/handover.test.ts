import test from "node:test";
import assert from "node:assert/strict";
import { buildEmailShareUrl, buildHandoverMessage, buildWhatsAppShareUrl, countChecklist } from "../src/handover.js";
import type { Report } from "../src/types.js";

function report(overrides: Partial<Report> = {}): Report {
  return {
    id: "abc123def456",
    proofCode: "SO-ABC123",
    status: "complete",
    verdict: "attention",
    verdictHeadline: "Needs attention before handover",
    verdictSummary: "Found 1 issue that a real customer would hit.",
    url: "https://www.client-site.com/",
    finalUrl: "https://www.client-site.com/",
    clientName: "Accra Dental Studio",
    preparedBy: "Felix Gbewonyo",
    createdAt: "2026-12-21T10:00:00.000Z",
    completedAt: "2026-12-21T10:00:10.000Z",
    errorMessage: null,
    progress: [],
    checklist: [
      { id: "a", category: "A", title: "Live, secure", status: "pass", summary: "", evidence: [] },
      { id: "b", category: "B", title: "Mobile layout overflows sideways", status: "fail", summary: "", evidence: [] },
      { id: "c", category: "C", title: "No on-page form detected", status: "warn", summary: "", evidence: [] },
    ],
    contactFindings: [],
    technical: null,
    screenshots: { desktop: true, mobile: true },
    approval: null,
    ...overrides,
  };
}

test("buildHandoverMessage includes client, host, verdict, counts, issues, link, and sender", () => {
  const msg = buildHandoverMessage(report(), "https://signoff-liart.vercel.app/r/abc123def456");
  assert.match(msg, /^Hi Accra Dental Studio,/);
  assert.match(msg, /client-site\.com/);
  assert.doesNotMatch(msg, /www\.client-site/);
  assert.match(msg, /Result: Needs attention before handover/);
  assert.match(msg, /Checklist: 1 passed, 1 warning, 1 needs fixing\./);
  assert.match(msg, /- Needs fix: Mobile layout overflows sideways/);
  assert.match(msg, /- Note: No on-page form detected/);
  assert.match(msg, /https:\/\/signoff-liart\.vercel\.app\/r\/abc123def456/);
  assert.match(msg, /Thanks,\nFelix Gbewonyo$/);
});

test("buildHandoverMessage falls back gracefully without client or sender names", () => {
  const msg = buildHandoverMessage(report({ clientName: "", preparedBy: "", checklist: [] }), "https://x.test/r/1");
  assert.match(msg, /^Hi,/);
  assert.doesNotMatch(msg, /Checklist:/);
  assert.doesNotMatch(msg, /Thanks,/);
});

test("WhatsApp and email share URLs encode the message safely", () => {
  const msg = "Hi & welcome\nLine 2?";
  const wa = buildWhatsAppShareUrl(msg);
  assert.ok(wa.startsWith("https://wa.me/?text="));
  assert.equal(decodeURIComponent(wa.slice("https://wa.me/?text=".length)), msg);
  const mail = buildEmailShareUrl(report(), msg);
  assert.ok(mail.startsWith("mailto:?subject="));
  assert.match(mail, /subject=Website%20handover%20proof%3A%20client-site.com/);
  assert.equal(decodeURIComponent(mail.split("&body=")[1]), msg);
});

test("countChecklist tallies pass, warn, and fail", () => {
  assert.deepEqual(countChecklist(report()), { pass: 1, warn: 1, fail: 1 });
});
