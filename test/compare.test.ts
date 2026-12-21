import test from "node:test";
import assert from "node:assert/strict";
import { compareReports, formatLoadDelta } from "../src/compare.js";
import { renderComparisonStrip, renderReportPage } from "../src/views.js";
import type { ChecklistItem, Report } from "../src/types.js";

function item(id: string, status: ChecklistItem["status"], title: string): ChecklistItem {
  return { id, category: id, title, status, summary: "", evidence: [] };
}

function report(overrides: Partial<Report>): Report {
  return {
    id: "aaaaaaaaaaaa",
    proofCode: "AAAA-AAAA",
    status: "complete",
    verdict: "attention",
    verdictHeadline: "Needs attention before handover",
    verdictSummary: "",
    url: "https://example.org/",
    finalUrl: "https://example.org/",
    clientName: "",
    preparedBy: "",
    createdAt: "2026-12-21T09:00:00.000Z",
    completedAt: "2026-12-21T09:00:10.000Z",
    errorMessage: null,
    progress: [],
    checklist: [],
    contactFindings: [],
    forms: [],
    technical: {
      requestedUrl: "https://example.org/",
      finalUrl: "https://example.org/",
      https: true,
      httpStatus: 200,
      loadTimeMs: 2400,
      pageTitle: "Example",
      viewportMeta: true,
      desktopViewport: { width: 1440, height: 900 },
      mobileViewport: { width: 390, height: 844 },
      mobileScrollWidth: 390,
      mobileOverflowPx: 0,
      brokenImageCount: 0,
      brokenImages: [],
      consoleErrors: [],
      pageErrors: [],
      checkedLinks: [],
      formsFound: 0,
      contactChannelsFound: 0,
      durationMs: 9000,
    },
    screenshots: { desktop: true, mobile: true },
    approval: null,
    ...overrides,
  };
}

test("compareReports finds fixed issues, new issues, load time delta and link status changes", () => {
  const previous = report({
    id: "prevprevprev",
    proofCode: "PREV-PREV",
    checklist: [item("mobile", "fail", "Sideways scrolling on phones"), item("navigation", "pass", "All links respond cleanly"), item("forms", "pass", "1 working form verified safely")],
    technical: { ...report({}).technical!, loadTimeMs: 2400, checkedLinks: [{ url: "https://example.org/contact", label: "Contact", status: 404, ok: false }] },
    contactFindings: [{ kind: "whatsapp", label: "Chat", href: "https://wa.me/00000000", target: "+00000000", status: "fail", detail: "" }],
  });
  const current = report({
    id: "currcurrcurr",
    verdict: "ready",
    previousReportId: "prevprevprev",
    checklist: [item("mobile", "pass", "Fits phone screens cleanly"), item("navigation", "pass", "All links respond cleanly"), item("forms", "warn", "No on-page form detected")],
    technical: { ...report({}).technical!, loadTimeMs: 1800, checkedLinks: [{ url: "https://example.org/contact", label: "Contact", status: 200, ok: true }] },
    contactFindings: [{ kind: "whatsapp", label: "Chat", href: "https://wa.me/00000000", target: "+233201234567", status: "pass", detail: "" }],
  });

  const c = compareReports(previous, current);
  assert.equal(c.previousId, "prevprevprev");
  assert.equal(c.previousProofCode, "PREV-PREV");
  assert.equal(c.fixedCount, 1);
  assert.equal(c.newCount, 1);
  assert.deepEqual(c.loadTime, { beforeMs: 2400, afterMs: 1800, deltaMs: -600 });
  assert.equal(formatLoadDelta(c.loadTime), "2.40s → 1.80s (−0.60s)");
  const tags = c.changes.map((ch) => ch.tag);
  assert.ok(tags.includes("Verdict"));
  assert.ok(tags.includes("Fixed"));
  assert.ok(tags.includes("New issue"));
  assert.ok(c.changes.some((ch) => ch.tag === "Link" && ch.tone === "good" && ch.text.includes("HTTP 404 → HTTP 200")));
  assert.ok(c.changes.some((ch) => ch.text.includes('"Chat" → +233201234567: fail → pass')));
  assert.equal(c.unchanged, false);
});

test("compareReports reports no changes when both runs match", () => {
  const a = report({ checklist: [item("mobile", "pass", "Fits phone screens cleanly")] });
  const b = report({ id: "bbbbbbbbbbbb", checklist: [item("mobile", "pass", "Fits phone screens cleanly")] });
  const c = compareReports(a, b);
  assert.equal(c.unchanged, true);
  assert.equal(c.fixedCount, 0);
  assert.equal(c.newCount, 0);
  assert.match(renderComparisonStrip(c), /No change in verdict/);
});

test("comparison strip renders only on re-run reports and links back to the previous proof sheet", () => {
  const previous = report({ id: "prevprevprev", proofCode: "PREV-PREV" });
  const current = report({ id: "currcurrcurr", previousReportId: "prevprevprev" });
  const base = { baseUrl: "https://signoff.example", telemetryHtml: "" };

  const firstRun = renderReportPage({ report: previous, ...base });
  assert.ok(!firstRun.includes('id="recheckComparison"'));
  assert.ok(firstRun.includes('data-prev="prevprevprev"'));

  const rerun = renderReportPage({ report: current, ...base, comparison: compareReports(previous, current) });
  assert.ok(rerun.includes('id="recheckComparison"'));
  assert.ok(rerun.includes("Re-check comparison"));
  assert.ok(rerun.includes('href="/r/prevprevprev"'));
  assert.ok(rerun.includes("previousReportId: rerunBtn.getAttribute(\"data-prev\")"));

  for (const html of [firstRun, rerun]) {
    assert.ok(html.includes('<script src="https://app.merryshipmas.com/u.js" data-project="signoff" defer><\/script>'));
  }
});
