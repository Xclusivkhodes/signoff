import type { CheckStatus, Report } from "./types.js";

export type ChangeTone = "good" | "bad" | "neutral";

export interface ComparisonChange {
  /** Short tag shown in the left column, e.g. "Fixed", "New issue". */
  tag: string;
  tone: ChangeTone;
  text: string;
}

export interface ReportComparison {
  previousId: string;
  previousProofCode: string;
  previousCheckedAt: string | null;
  previousVerdict: Report["verdict"];
  currentVerdict: Report["verdict"];
  fixedCount: number;
  newCount: number;
  loadTime: { beforeMs: number; afterMs: number; deltaMs: number } | null;
  changes: ComparisonChange[];
  unchanged: boolean;
}

function linkState(l: { status: number | null; ok: boolean; error?: string }): string {
  if (l.status !== null) return "HTTP " + l.status;
  return l.error || "Unreachable";
}

function secs(ms: number): string {
  return (ms / 1000).toFixed(2) + "s";
}

const isIssue = (s: CheckStatus) => s === "fail" || s === "warn";

/**
 * Compare a re-run report with the proof sheet it was re-run from.
 * Pure function: both reports are real stored checks, nothing is invented.
 */
export function compareReports(previous: Report, current: Report): ReportComparison {
  const changes: ComparisonChange[] = [];
  let fixedCount = 0;
  let newCount = 0;

  // 1. Overall verdict
  if (previous.verdict !== current.verdict) {
    const label = (v: Report["verdict"]) => (v === "ready" ? "Ready for client handover" : "Needs attention");
    changes.push({
      tag: "Verdict",
      tone: current.verdict === "ready" ? "good" : "bad",
      text: label(previous.verdict) + " → " + label(current.verdict),
    });
  }

  // 2. Checklist items, matched by id
  const prevItems = new Map(previous.checklist.map((i) => [i.id, i]));
  for (const item of current.checklist) {
    const before = prevItems.get(item.id);
    if (!before || before.status === item.status) continue;
    const wasIssue = isIssue(before.status);
    const nowIssue = isIssue(item.status);
    if (wasIssue && !nowIssue) {
      fixedCount++;
      changes.push({ tag: "Fixed", tone: "good", text: item.category + ": " + item.title + " (was: " + before.title + ")" });
    } else if (!wasIssue && nowIssue) {
      newCount++;
      changes.push({ tag: "New issue", tone: "bad", text: item.category + ": " + item.title });
    } else if (wasIssue && nowIssue) {
      const improved = before.status === "fail" && item.status === "warn";
      if (improved) fixedCount++;
      else newCount++;
      changes.push({
        tag: improved ? "Improved" : "Worse",
        tone: improved ? "good" : "bad",
        text: item.category + ": " + before.title + " → " + item.title,
      });
    }
  }

  // 3. Contact / booking link findings, matched by kind + href
  const key = (c: { kind: string; href: string }) => c.kind + "|" + c.href;
  const prevContacts = new Map(previous.contactFindings.map((c) => [key(c), c]));
  const curContacts = new Map(current.contactFindings.map((c) => [key(c), c]));
  for (const c of current.contactFindings) {
    const before = prevContacts.get(key(c));
    if (!before) {
      changes.push({
        tag: "Added",
        tone: c.status === "fail" ? "bad" : "neutral",
        text: 'Now detected: "' + c.label + '" → ' + c.target + " (" + c.status + ")",
      });
    } else if (before.status !== c.status) {
      const better = !isIssue(c.status) && isIssue(before.status);
      changes.push({
        tag: better ? "Fixed" : "Changed",
        tone: better ? "good" : isIssue(c.status) ? "bad" : "neutral",
        text: '"' + c.label + '" → ' + c.target + ": " + before.status + " → " + c.status,
      });
    }
  }
  for (const c of previous.contactFindings) {
    if (!curContacts.has(key(c))) {
      changes.push({
        tag: "Removed",
        tone: "neutral",
        text: 'No longer detected: "' + c.label + '" → ' + c.target,
      });
    }
  }

  // 4. Navigation / CTA link status changes, matched by URL
  const prevLinks = new Map((previous.technical?.checkedLinks || []).map((l) => [l.url, l]));
  const curLinks = new Map((current.technical?.checkedLinks || []).map((l) => [l.url, l]));
  for (const l of current.technical?.checkedLinks || []) {
    const before = prevLinks.get(l.url);
    if (!before) continue;
    if (before.ok !== l.ok || before.status !== l.status) {
      changes.push({
        tag: "Link",
        tone: !before.ok && l.ok ? "good" : before.ok && !l.ok ? "bad" : "neutral",
        text: '"' + l.label + '" (' + l.url + "): " + linkState(before) + " → " + linkState(l),
      });
    }
  }
  for (const l of previous.technical?.checkedLinks || []) {
    if (!curLinks.has(l.url) && !l.ok) {
      changes.push({ tag: "Link", tone: "neutral", text: 'Previously failing link no longer checked: "' + l.label + '" (' + l.url + ")" });
    }
  }

  // 5. Load time
  let loadTime: ReportComparison["loadTime"] = null;
  const b = previous.technical?.loadTimeMs;
  const a = current.technical?.loadTimeMs;
  if (typeof a === "number" && typeof b === "number") {
    loadTime = { beforeMs: b, afterMs: a, deltaMs: a - b };
  }

  return {
    previousId: previous.id,
    previousProofCode: previous.proofCode,
    previousCheckedAt: previous.completedAt || previous.createdAt,
    previousVerdict: previous.verdict,
    currentVerdict: current.verdict,
    fixedCount,
    newCount,
    loadTime,
    changes,
    unchanged: changes.length === 0,
  };
}

export function formatLoadDelta(loadTime: ReportComparison["loadTime"]): string | null {
  if (!loadTime) return null;
  const d = loadTime.deltaMs;
  const sign = d > 0 ? "+" : d < 0 ? "−" : "±";
  return secs(loadTime.beforeMs) + " → " + secs(loadTime.afterMs) + " (" + sign + (Math.abs(d) / 1000).toFixed(2) + "s)";
}
