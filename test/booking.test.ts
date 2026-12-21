import test from "node:test";
import assert from "node:assert/strict";
import { analyzeContactLinks, isBookingDestination } from "../src/analyzer.js";

const link = (href: string, text: string, isHeaderOrNav = false) => ({
  href,
  text,
  tag: "a",
  isHeaderOrNav,
  isCta: !isHeaderOrNav,
});

const bookingLabels = (findings: ReturnType<typeof analyzeContactLinks>) =>
  findings.filter((f) => f.kind === "booking").map((f) => f.label);

test("cal.com marketing links (Pricing, Sign in) are NOT flagged as booking links", () => {
  const findings = analyzeContactLinks(
    [
      link("https://cal.com/pricing", "Pricing", true),
      link("https://app.cal.com/auth/login", "Sign in", true),
      link("/login", "Sign in"),
      link("/signup", "Get started"),
      link("https://cal.com/enterprise", "Enterprise", true),
      link("https://cal.com/docs", "Docs", true),
      link("https://cal.com/blog", "Blog"),
      link("https://cal.com/", "Cal.com"),
      link("https://cal.com/about", "About"),
      link("https://cal.com/en/pricing", "Pricing"),
      link("https://calendly.com/pricing", "Calendly pricing"),
    ],
    "https://cal.com/"
  );
  assert.deepEqual(bookingLabels(findings), []);
});

test("real booking links ARE flagged: cal.com/felix/30min, calendly.com/acme/intro, Book a call", () => {
  const findings = analyzeContactLinks(
    [
      link("https://cal.com/felix/30min", "30 min meeting"),
      link("https://calendly.com/acme/intro", "Intro call"),
      link("https://calendly.com/acme", "Book a call"),
      link("https://cal.com/pricing", "Book a call"),
      link("https://tidycal.com/studio/consult", "Consult"),
      link("https://acuityscheduling.com/schedule.php?owner=123", "Schedule"),
    ],
    "https://clientstudio.example/"
  );
  assert.deepEqual(bookingLabels(findings), [
    "30 min meeting",
    "Intro call",
    "Book a call",
    "Book a call",
    "Consult",
    "Schedule",
  ]);
});

test("on cal.com itself, a real booking page link is still recognised", () => {
  const findings = analyzeContactLinks(
    [link("https://cal.com/pricing", "Pricing", true), link("https://cal.com/rick/get-started", "Talk to sales"),
      link("https://cal.com/features/booking-questions", "Booking questions", true),
      link("https://cal.com/rick/30min", "Rick"),
      link("https://cal.com/team/acme/intro", "Acme team"),
      link("https://cal.com/talk-to-sales", "Book a demo"),],
    "https://cal.com/"
  );
  assert.deepEqual(bookingLabels(findings), ["Rick", "Acme team", "Book a demo"]);
  assert.match(findings[0].detail, /site being checked/);
});

test("dead booking CTA placeholders are still failures", () => {
  const findings = analyzeContactLinks([link("#", "Book Appointment")], "https://clientstudio.example/");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].status, "fail");
});

test("isBookingDestination classifies provider paths", () => {
  assert.equal(isBookingDestination(new URL("https://cal.com/pricing"), "Pricing"), false);
  assert.equal(isBookingDestination(new URL("https://cal.com/felix/30min"), "Felix"), true);
  assert.equal(isBookingDestination(new URL("https://cal.com/"), "Home"), false);
  assert.equal(isBookingDestination(new URL("https://calendly.com/login"), "Log in"), false);
  assert.equal(isBookingDestination(new URL("https://buy.stripe.com/abc123"), "Pay"), true);
});
