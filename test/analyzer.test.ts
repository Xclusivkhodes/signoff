import test from "node:test";
import assert from "node:assert/strict";
import { analyzeContactLinks, analyzeForms, buildHandoverChecklist } from "../src/analyzer.js";

test("analyzeContactLinks validates WhatsApp, phone, email, and dead booking CTAs", () => {
  const findings = analyzeContactLinks([
    { href: "https://wa.me/233201234567", text: "Chat on WhatsApp", tag: "a", isHeaderOrNav: false, isCta: true },
    { href: "https://wa.me/00000000", text: "Broken WA", tag: "a", isHeaderOrNav: false, isCta: true },
    { href: "tel:+233551234567", text: "Call us", tag: "a", isHeaderOrNav: false, isCta: false },
    { href: "mailto:hello@clientstudio.com", text: "Email", tag: "a", isHeaderOrNav: false, isCta: false },
    { href: "mailto:test@example.com", text: "Placeholder Email", tag: "a", isHeaderOrNav: false, isCta: false },
    { href: "#", text: "Book Appointment", tag: "a", isHeaderOrNav: false, isCta: true },
    { href: "https://cal.com/acme/intro", text: "Schedule Call", tag: "a", isHeaderOrNav: false, isCta: true },
  ]);

  const byLabel = new Map(findings.map((f) => [f.label, f]));
  assert.equal(byLabel.get("Chat on WhatsApp")?.status, "pass");
  assert.equal(byLabel.get("Broken WA")?.status, "fail");
  assert.equal(byLabel.get("Call us")?.status, "pass");
  assert.equal(byLabel.get("Email")?.status, "pass");
  assert.equal(byLabel.get("Placeholder Email")?.status, "fail");
  assert.equal(byLabel.get("Book Appointment")?.status, "fail");
  assert.equal(byLabel.get("Schedule Call")?.status, "pass");
});

test("analyzeForms reports safe verification without submission", () => {
  const res = analyzeForms([
    {
      index: 0,
      action: "/api/contact",
      method: "POST",
      fieldCount: 4,
      requiredCount: 3,
      fieldTypes: ["text", "email", "tel", "textarea"],
      labels: ["Name", "Email", "Phone", "Message"],
      hasSubmitButton: true,
      submitText: "Send Message",
      submitDisabled: false,
      interactiveVerified: true,
    },
  ]);

  assert.equal(res.status, "pass");
  assert.ok(res.evidence.some((e) => e.includes("Stopped strictly before submit")));
});

test("buildHandoverChecklist marks verdict ready when all flows pass and attention when mobile overflows", () => {
  const baseTech = {
    requestedUrl: "https://example.org/",
    finalUrl: "https://example.org/",
    https: true,
    httpStatus: 200,
    loadTimeMs: 1200,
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
    checkedLinks: [{ url: "https://example.org/about", label: "About", status: 200, ok: true }],
    formsFound: 1,
    contactChannelsFound: 1,
    durationMs: 9000,
  };

  const ready = buildHandoverChecklist({
    technical: baseTech,
    forms: [
      {
        index: 0,
        action: "/contact",
        method: "POST",
        fieldCount: 3,
        requiredCount: 2,
        fieldTypes: ["text", "email", "textarea"],
        labels: ["Name", "Email", "Message"],
        hasSubmitButton: true,
        submitText: "Send",
        submitDisabled: false,
        interactiveVerified: true,
      },
    ],
    contactFindings: [
      {
        kind: "whatsapp",
        label: "WhatsApp",
        href: "https://wa.me/233201234567",
        target: "+233201234567",
        status: "pass",
        detail: "WhatsApp link routes cleanly to +233201234567.",
      },
    ],
    checkedLinks: baseTech.checkedLinks,
  });
  assert.equal(ready.verdict, "ready");

  const brokenMobile = buildHandoverChecklist({
    technical: { ...baseTech, mobileScrollWidth: 440, mobileOverflowPx: 50 },
    forms: [],
    contactFindings: [],
    checkedLinks: [],
  });
  assert.equal(brokenMobile.verdict, "attention");
});
