import type { Report } from "./types.js";

export interface ChecklistCounts {
  pass: number;
  warn: number;
  fail: number;
}

export function countChecklist(report: Pick<Report, "checklist">): ChecklistCounts {
  const counts: ChecklistCounts = { pass: 0, warn: 0, fail: 0 };
  for (const item of report.checklist) counts[item.status]++;
  return counts;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Plain-English, ready-to-send handover message for WhatsApp or email. */
export function buildHandoverMessage(report: Report, shareUrl: string): string {
  const site = report.finalUrl || report.url;
  const host = hostOf(site);
  const client = report.clientName.trim();
  const counts = countChecklist(report);
  const lines: string[] = [];

  lines.push(client ? "Hi " + client + "," : "Hi,");
  lines.push("");
  lines.push(
    "The handover check for " + host + " is complete. I opened the live site in a real browser on desktop and mobile and tested the customer flows."
  );
  lines.push("");
  lines.push("Result: " + (report.verdictHeadline || "Handover check complete"));
  if (report.verdictSummary) lines.push(report.verdictSummary);

  const parts: string[] = [];
  parts.push(counts.pass + " passed");
  if (counts.warn) parts.push(counts.warn + " warning" + (counts.warn === 1 ? "" : "s"));
  if (counts.fail) parts.push(counts.fail + " need" + (counts.fail === 1 ? "s" : "") + " fixing");
  if (report.checklist.length) lines.push("Checklist: " + parts.join(", ") + ".");

  const attention = report.checklist.filter((c) => c.status !== "pass");
  if (attention.length) {
    lines.push("");
    for (const item of attention.slice(0, 4)) {
      lines.push("- " + (item.status === "fail" ? "Needs fix" : "Note") + ": " + item.title);
    }
  }

  lines.push("");
  lines.push("See the proof sheet with live desktop and mobile screenshots, and sign off here:");
  lines.push(shareUrl);

  if (report.preparedBy.trim()) {
    lines.push("");
    lines.push("Thanks,");
    lines.push(report.preparedBy.trim());
  }
  return lines.join("\n");
}

export function buildWhatsAppShareUrl(message: string): string {
  return "https://wa.me/?text=" + encodeURIComponent(message);
}

export function buildEmailShareUrl(report: Report, message: string): string {
  const host = hostOf(report.finalUrl || report.url);
  const subject = "Website handover proof: " + host;
  return "mailto:?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(message);
}
