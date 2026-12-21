import type {
  CheckedLink,
  ChecklistItem,
  CheckStatus,
  ContactFinding,
  DiscoveredForm,
  DiscoveredLink,
  TechnicalDetails,
} from "./types.js";

const BOOKING_DOMAINS = [
  "calendly.com",
  "cal.com",
  "acuityscheduling.com",
  "squareup.com",
  "square.site",
  "setmore.com",
  "simplybook.me",
  "fresha.com",
  "booksy.com",
  "vagaro.com",
  "checkout.stripe.com",
  "buy.stripe.com",
  "paystack.com",
  "paystack.shop",
  "flutterwave.com",
  "tidycal.com",
  "savvycal.com",
];

const BOOKING_TEXT_RE = /\b(book|booking|schedule|appointment|reserve|reservation|checkout|order now|buy now|get a quote|request quote)\b/i;

const PLACEHOLDER_PHONES = new Set([
  "0000000",
  "00000000",
  "000000000",
  "0000000000",
  "1234567",
  "12345678",
  "123456789",
  "1234567890",
  "1111111111",
  "9999999999",
]);

function formatPhoneReadable(digits: string): string {
  if (!digits) return "";
  return "+" + digits;
}

export function analyzeContactLinks(links: DiscoveredLink[]): ContactFinding[] {
  const findings: ContactFinding[] = [];
  const seen = new Set<string>();

  for (const link of links) {
    const rawHref = (link.href || "").trim();
    const label = (link.text || "").trim() || "Button / link";
    if (!rawHref) continue;

    const lower = rawHref.toLowerCase();

    // 1. WhatsApp links
    if (lower.includes("wa.me") || lower.includes("whatsapp.com") || lower.startsWith("whatsapp:")) {
      const key = "wa:" + rawHref;
      if (seen.has(key)) continue;
      seen.add(key);

      let digits = "";
      try {
        const u = new URL(rawHref);
        if (u.hostname.includes("wa.me")) {
          digits = u.pathname.replace(/\D/g, "");
        } else {
          digits = (u.searchParams.get("phone") || "").replace(/\D/g, "");
        }
      } catch {
        const m = rawHref.match(/(\d{7,15})/);
        digits = m ? m[1] : "";
      }

      if (!digits) {
        findings.push({
          kind: "whatsapp",
          label,
          href: rawHref,
          target: "Missing phone number",
          status: "fail",
          detail: `WhatsApp link ("${label}") is missing a destination phone number.`,
        });
      } else if (digits.length < 7 || digits.length > 15 || PLACEHOLDER_PHONES.has(digits)) {
        findings.push({
          kind: "whatsapp",
          label,
          href: rawHref,
          target: formatPhoneReadable(digits),
          status: "fail",
          detail: `WhatsApp link ("${label}") points to an invalid or placeholder number (${formatPhoneReadable(digits)}).`,
        });
      } else {
        findings.push({
          kind: "whatsapp",
          label,
          href: rawHref,
          target: formatPhoneReadable(digits),
          status: "pass",
          detail: `WhatsApp link ("${label}") routes cleanly to ${formatPhoneReadable(digits)}.`,
        });
      }
      continue;
    }

    // 2. Phone links (tel:)
    if (lower.startsWith("tel:")) {
      const key = "tel:" + rawHref;
      if (seen.has(key)) continue;
      seen.add(key);

      const digits = rawHref.slice(4).replace(/\D/g, "");
      if (digits.length < 7 || digits.length > 15 || PLACEHOLDER_PHONES.has(digits)) {
        findings.push({
          kind: "phone",
          label,
          href: rawHref,
          target: rawHref.slice(4) || "(empty)",
          status: "fail",
          detail: `Tap-to-call link ("${label}") has an incomplete or placeholder number.`,
        });
      } else {
        findings.push({
          kind: "phone",
          label,
          href: rawHref,
          target: rawHref.slice(4),
          status: "pass",
          detail: `Tap-to-call link ("${label}") dials ${rawHref.slice(4)} cleanly.`,
        });
      }
      continue;
    }

    // 3. Email links (mailto:)
    if (lower.startsWith("mailto:")) {
      const key = "mail:" + rawHref;
      if (seen.has(key)) continue;
      seen.add(key);

      const address = rawHref.slice(7).split("?")[0].trim();
      const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(address);
      const isPlaceholder = /example\.com$|test\.com$|youremail|yourname/i.test(address);
      if (!validEmail || isPlaceholder) {
        findings.push({
          kind: "email",
          label,
          href: rawHref,
          target: address || "(empty)",
          status: "fail",
          detail: `Email link ("${label}") uses an invalid or placeholder address (${address || "empty"}).`,
        });
      } else {
        findings.push({
          kind: "email",
          label,
          href: rawHref,
          target: address,
          status: "pass",
          detail: `Email link ("${label}") opens a message to ${address}.`,
        });
      }
      continue;
    }

    // 4. Booking / checkout links
    const isDeadPlaceholder = rawHref === "#" || lower === "javascript:void(0)" || lower === "javascript:;";
    if (BOOKING_TEXT_RE.test(label) && isDeadPlaceholder) {
      const key = "dead:" + label;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push({
        kind: "booking",
        label,
        href: rawHref,
        target: rawHref,
        status: "fail",
        detail: `"${label}" button points to a placeholder link ("${rawHref}") instead of a real page or booking tool.`,
      });
      continue;
    }

    try {
      const u = new URL(rawHref);
      const host = u.hostname.toLowerCase();
      const isBookingDomain = BOOKING_DOMAINS.some((d) => host === d || host.endsWith("." + d));
      if (isBookingDomain) {
        const key = "book:" + rawHref;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push({
          kind: "booking",
          label,
          href: rawHref,
          target: u.hostname + (u.pathname !== "/" ? u.pathname : ""),
          status: "pass",
          detail: `Booking / checkout CTA ("${label}") links to ${u.hostname}.`,
        });
      }
    } catch {
      // ignore non-URL hrefs
    }
  }

  return findings;
}

export function analyzeForms(forms: DiscoveredForm[]): ChecklistItem {
  if (forms.length === 0) {
    return {
      id: "forms",
      category: "Lead & Contact Forms",
      title: "No on-page form detected",
      status: "warn",
      summary: "No visible contact, quote, or booking form was found on this landing page.",
      evidence: [
        "If customers reach out through WhatsApp, email, or a separate /contact page, this is completely fine.",
        "If you expected a contact form on the homepage, double-check that it renders visibly on load.",
      ],
    };
  }

  const usableForms = forms.filter((f) => f.fieldCount > 0);
  const missingSubmit = usableForms.filter((f) => !f.hasSubmitButton || f.submitDisabled);

  if (usableForms.length === 0) {
    return {
      id: "forms",
      category: "Lead & Contact Forms",
      title: "Form container has no visible inputs",
      status: "warn",
      summary: `Found ${forms.length} form element(s), but none contained visible text or selection fields.`,
      evidence: ["Stopped safely without submitting anything."],
    };
  }

  const evidence: string[] = [];
  for (const f of usableForms.slice(0, 3)) {
    const sampleLabels = f.labels.filter(Boolean).slice(0, 4).join(", ");
    const submitDesc = f.hasSubmitButton
      ? `"${f.submitText || "Submit"}" button is ${f.submitDisabled ? "disabled" : "ready"}`
      : "no visible submit button found";
    const typedNote = f.interactiveVerified ? "input field accepted typing cleanly" : "fields inspected";
    evidence.push(
      `Form #${f.index + 1}: ${f.fieldCount} visible field(s)${sampleLabels ? ` (${sampleLabels})` : ""}; ${submitDesc}; ${typedNote}.`
    );
  }
  evidence.push("Stopped strictly before submit — no test enquiry was sent to the client's inbox.");

  if (missingSubmit.length > 0 && missingSubmit.length === usableForms.length) {
    return {
      id: "forms",
      category: "Lead & Contact Forms",
      title: "Form submit button needs checking",
      status: "fail",
      summary: `Found ${usableForms.length} form(s), but the submit button appears missing or disabled before user input.`,
      evidence,
    };
  }

  return {
    id: "forms",
    category: "Lead & Contact Forms",
    title: `${usableForms.length} working form${usableForms.length > 1 ? "s" : ""} verified safely`,
    status: "pass",
    summary: `Customer form fields are visible, interactive, and wired to a submit button (stopped safely before submit).`,
    evidence,
  };
}

export interface WalkthroughSummaryInput {
  technical: TechnicalDetails;
  forms: DiscoveredForm[];
  contactFindings: ContactFinding[];
  checkedLinks: CheckedLink[];
}

export function buildHandoverChecklist(input: WalkthroughSummaryInput): {
  checklist: ChecklistItem[];
  verdict: "ready" | "attention";
  verdictHeadline: string;
  verdictSummary: string;
} {
  const { technical, forms, contactFindings, checkedLinks } = input;
  const checklist: ChecklistItem[] = [];

  // 1. Reachability, HTTPS & First Impression
  const httpOk = technical.httpStatus !== null && technical.httpStatus >= 200 && technical.httpStatus < 400;
  const loadSec = (technical.loadTimeMs / 1000).toFixed(1);
  let reachStatus: CheckStatus = "pass";
  let reachTitle = "Live, secure, and loads cleanly";
  let reachSummary = `Site responded securely over HTTPS in ${loadSec}s with no blocking errors.`;

  if (!httpOk) {
    reachStatus = "fail";
    reachTitle = `Page returned an error (HTTP ${technical.httpStatus ?? "unreachable"})`;
    reachSummary = "Visitors cannot load the site reliably right now.";
  } else if (!technical.https) {
    reachStatus = "fail";
    reachTitle = "Site is not using HTTPS";
    reachSummary = "Browsers will show a 'Not Secure' warning to clients and customers.";
  } else if (technical.brokenImageCount > 0 || technical.pageErrors.length > 0) {
    reachStatus = "warn";
    reachTitle = "Live over HTTPS, with minor visual or script warnings";
    reachSummary = `Site loaded in ${loadSec}s, but a few assets or background scripts reported issues.`;
  } else if (technical.loadTimeMs > 6000) {
    reachStatus = "warn";
    reachTitle = `Live over HTTPS, but slow first load (${loadSec}s)`;
    reachSummary = "The page loads cleanly, though mobile visitors on slower connections may wait a few seconds.";
  }

  const reachEvidence: string[] = [
    `Security: ${technical.https ? "Valid HTTPS connection" : "Unencrypted HTTP (needs SSL)"}`,
    `Response: HTTP ${technical.httpStatus ?? "—"} in ${loadSec}s`,
    technical.brokenImageCount === 0
      ? "Images: All visible images loaded cleanly"
      : `Images: ${technical.brokenImageCount} visible image(s) failed to load`,
    technical.pageErrors.length === 0 && technical.consoleErrors.length === 0
      ? "Browser health: Zero runtime errors detected"
      : `Browser health: ${technical.pageErrors.length} page error(s), ${technical.consoleErrors.length} console error(s)`,
  ];

  checklist.push({
    id: "reachability",
    category: "First Impression & Security",
    title: reachTitle,
    status: reachStatus,
    summary: reachSummary,
    evidence: reachEvidence,
  });

  // 2. Mobile Experience (390x844)
  const overflow = technical.mobileOverflowPx;
  let mobileStatus: CheckStatus = "pass";
  let mobileTitle = "Fits phone screens cleanly";
  let mobileSummary = "No sideways scrolling on a standard 390px phone screen.";

  if (overflow > 8) {
    mobileStatus = "fail";
    mobileTitle = "Mobile layout overflows sideways";
    mobileSummary = `Content extends ${overflow}px past the right edge of a 390px phone screen, causing horizontal scrolling.`;
  } else if (!technical.viewportMeta) {
    mobileStatus = "warn";
    mobileTitle = "Missing mobile viewport tag";
    mobileSummary = "Phones may zoom the page out like a desktop site unless a responsive viewport tag is set.";
  }

  checklist.push({
    id: "mobile",
    category: "Mobile Readiness",
    title: mobileTitle,
    status: mobileStatus,
    summary: mobileSummary,
    evidence: [
      `Measured mobile width: ${technical.mobileScrollWidth}px inside a 390px screen (${overflow <= 2 ? "exact fit" : `+${overflow}px overflow`}).`,
      `Responsive viewport tag: ${technical.viewportMeta ? "Present" : "Not detected"}.`,
    ],
  });

  // 3. Forms (safe check)
  checklist.push(analyzeForms(forms));

  // 4. WhatsApp, Phone, Email & Booking Channels
  if (contactFindings.length === 0) {
    checklist.push({
      id: "contact",
      category: "WhatsApp, Call & Booking Links",
      title: "No direct WhatsApp, call, or booking link found",
      status: "warn",
      summary: "No wa.me, tap-to-call, email, or external booking link was detected on this page.",
      evidence: [
        "If customers contact the business through an on-page form or another page, no action is needed.",
      ],
    });
  } else {
    const failedContacts = contactFindings.filter((c) => c.status === "fail");
    const passedContacts = contactFindings.filter((c) => c.status === "pass");
    checklist.push({
      id: "contact",
      category: "WhatsApp, Call & Booking Links",
      title:
        failedContacts.length > 0
          ? `${failedContacts.length} contact or booking link${failedContacts.length > 1 ? "s" : ""} need fixing`
          : `${passedContacts.length} direct contact channel${passedContacts.length > 1 ? "s" : ""} verified`,
      status: failedContacts.length > 0 ? "fail" : "pass",
      summary:
        failedContacts.length > 0
          ? "At least one WhatsApp, phone, email, or booking button has a missing or placeholder destination."
          : "All discovered WhatsApp, call, email, and booking links are properly formatted.",
      evidence: contactFindings.slice(0, 6).map((c) => c.detail),
    });
  }

  // 5. Key Navigation & CTA Links
  if (checkedLinks.length === 0) {
    checklist.push({
      id: "navigation",
      category: "Navigation & Key Buttons",
      title: "Single-page layout checked",
      status: "pass",
      summary: "No broken external or subpage links were found on this page.",
      evidence: ["All primary actions stay on the same page or use anchor sections."],
    });
  } else {
    const broken = checkedLinks.filter((l) => !l.ok);
    const okCount = checkedLinks.length - broken.length;
    checklist.push({
      id: "navigation",
      category: "Navigation & Key Buttons",
      title:
        broken.length === 0
          ? `All ${checkedLinks.length} checked links respond cleanly`
          : `${broken.length} of ${checkedLinks.length} checked links failed`,
      status: broken.length === 0 ? "pass" : broken.length >= 2 ? "fail" : "warn",
      summary:
        broken.length === 0
          ? "Every tested menu item and primary button opened a working page."
          : `${okCount} links responded cleanly, while ${broken.length} returned an error or timed out.`,
      evidence:
        broken.length === 0
          ? [`Checked ${checkedLinks.length} navigation and CTA links — zero 404s or dead destinations.`]
          : broken.slice(0, 5).map((b) => `"${b.label}" → ${b.status ? `HTTP ${b.status}` : b.error || "unreachable"} (${b.url})`),
    });
  }

  const failCount = checklist.filter((i) => i.status === "fail").length;
  const warnCount = checklist.filter((i) => i.status === "warn").length;

  if (failCount === 0) {
    return {
      checklist,
      verdict: "ready",
      verdictHeadline: "Ready for client handover",
      verdictSummary:
        warnCount === 0
          ? "All key customer flows passed on desktop and mobile with live visual proof."
          : `Core customer flows passed on desktop and mobile (${warnCount} minor note${warnCount > 1 ? "s" : ""} below to review).`,
    };
  }

  return {
    checklist,
    verdict: "attention",
    verdictHeadline: "Needs attention before handover",
    verdictSummary: `Found ${failCount} issue${failCount > 1 ? "s" : ""} that a real customer would hit. Fix ${failCount > 1 ? "them" : "it"} and run a fresh proof check before handing over.`,
  };
}
