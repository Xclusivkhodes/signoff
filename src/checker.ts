import fs from "node:fs";
import { chromium, type Browser } from "playwright-core";
import { analyzeContactLinks, buildHandoverChecklist } from "./analyzer.js";
import { validatePublicUrl } from "./ssrf.js";
import type { ReportStore } from "./store.js";
import type {
  CheckedLink,
  DiscoveredForm,
  DiscoveredLink,
  ProgressStep,
  Report,
  RunPhase,
  TechnicalDetails,
} from "./types.js";

const CHECK_TIMEOUT_MS = 45_000;
const LINK_CHECK_TIMEOUT_MS = 4_000;
const MAX_LINKS_TO_CHECK = 12;

export type ProgressCallback = (step: ProgressStep) => void;

function resolveChromeExecutable(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  const bundled = chromium.executablePath();
  if (bundled && fs.existsSync(bundled)) {
    return bundled;
  }
  const candidates = [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}


export function useServerlessChromium(): boolean {
  return Boolean(process.env.VERCEL) || process.env.SIGNOFF_USE_SPARTICUZ === "1";
}

/** Launch Chromium: @sparticuz/chromium on Vercel serverless, local Playwright/Chrome elsewhere. */
export async function launchBrowser(): Promise<Browser> {
  if (useServerlessChromium()) {
    const sparticuz = (await import("@sparticuz/chromium")).default;
    // No WebGL needed for screenshots; saves memory and avoids swiftshader issues.
    sparticuz.setGraphicsMode = false;
    return chromium.launch({
      args: sparticuz.args,
      executablePath: await sparticuz.executablePath(),
      headless: true,
    });
  }
  return chromium.launch({
    headless: true,
    executablePath: resolveChromeExecutable(),
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
}

async function checkSingleLink(link: { url: string; label: string }): Promise<CheckedLink> {
  const valid = await validatePublicUrl(link.url);
  if (!valid.ok) {
    return { url: link.url, label: link.label, status: null, ok: false, error: "Blocked private address" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LINK_CHECK_TIMEOUT_MS);
  const headers = {
    "User-Agent": "SignoffHandoverCheck/1.0 (+https://github.com/Xclusivkhodes/signoff)",
    Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
  };

  try {
    let res = await fetch(link.url, {
      method: "HEAD",
      redirect: "follow",
      signal: controller.signal,
      headers,
    });
    if (res.status === 405 || res.status === 403 || res.status === 501) {
      res = await fetch(link.url, {
        method: "GET",
        redirect: "follow",
        signal: controller.signal,
        headers,
      });
    }
    const isLinkedinBotShield = res.status === 999 && /linkedin\.com/i.test(link.url);
    const ok = (res.status >= 200 && res.status < 400) || isLinkedinBotShield;
    return { url: link.url, label: link.label, status: res.status, ok };
  } catch (err) {
    const msg = err instanceof Error && err.name === "AbortError" ? "Timed out" : "Connection failed";
    return { url: link.url, label: link.label, status: null, ok: false, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

export async function runHandoverCheck(
  report: Report,
  store: ReportStore,
  onProgress: ProgressCallback
): Promise<Report> {
  const startedAt = Date.now();
  const deadline = startedAt + CHECK_TIMEOUT_MS;
  const remainingMs = () => Math.max(2000, deadline - Date.now());

  const emit = async (phase: RunPhase, label: string) => {
    const step: ProgressStep = { phase, label, at: new Date().toISOString() };
    report.progress.push(step);
    await store.save(report);
    onProgress(step);
  };

  let browser: Browser | null = null;

  try {
    await emit("connecting", "Opening live browser session…");

    browser = await launchBrowser();

    // ─── DESKTOP PASS (1440×900) ───────────────────────────────────────────
    await emit("desktop_load", "Loading live site on Desktop (1440×900)…");
    const desktopCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 SignoffCheck/1.0",
      ignoreHTTPSErrors: false,
    });
    const page = await desktopCtx.newPage();

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        const text = msg.text().slice(0, 240);
        if (consoleErrors.length < 15) consoleErrors.push(text);
      }
    });
    page.on("pageerror", (err) => {
      if (pageErrors.length < 15) pageErrors.push(String(err.message || err).slice(0, 240));
    });

    const navStart = Date.now();
    const response = await page.goto(report.url, {
      waitUntil: "domcontentloaded",
      timeout: Math.min(12_000, remainingMs()),
    });
    // Give SPAs / web fonts a brief moment to settle without hanging on analytics streams
    await page.waitForLoadState("networkidle", { timeout: 2_500 }).catch(() => {});
    await page.waitForTimeout(300);
    const loadTimeMs = Date.now() - navStart;

    const finalUrl = page.url();
    // Re-validate final URL after redirects against SSRF
    const redirectCheck = await validatePublicUrl(finalUrl);
    if (!redirectCheck.ok) {
      throw new Error("Site redirected to a private or disallowed address.");
    }

    const httpStatus = response ? response.status() : null;
    const pageTitle = (await page.title().catch(() => "")) || "";

    // Capture desktop screenshot
    const desktopShot = await page.screenshot({ type: "jpeg", quality: 76, fullPage: false });
    await store.saveScreenshot(report.id, "desktop", desktopShot);
    report.screenshots.desktop = true;

    // Inspect images, viewport meta, links, and forms on Desktop
    await emit("forms_check", "Inspecting contact forms safely (stopping before submit)…");

    const domData = await page.evaluate(() => {
      const isVisible = (el: Element): boolean => {
        const style = window.getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0) {
          return false;
        }
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };

      // Broken images
      const brokenImages: string[] = [];
      for (const img of Array.from(document.querySelectorAll("img"))) {
        if (!isVisible(img)) continue;
        if (img.complete && img.naturalWidth === 0) {
          brokenImages.push((img.currentSrc || img.src || "inline image").slice(0, 160));
        }
      }

      // Viewport meta
      const viewportMeta = Boolean(document.querySelector('meta[name="viewport"]'));

      // Forms
      const forms: Array<{
        index: number;
        action: string | null;
        method: string;
        fieldCount: number;
        requiredCount: number;
        fieldTypes: string[];
        labels: string[];
        hasSubmitButton: boolean;
        submitText: string | null;
        submitDisabled: boolean;
        interactiveVerified: boolean;
      }> = [];

      const formEls = Array.from(document.querySelectorAll("form"));
      formEls.forEach((form, idx) => {
        if (!isVisible(form)) return;
        const inputs = Array.from(
          form.querySelectorAll("input:not([type='hidden']):not([type='submit']):not([type='button']), textarea, select")
        ).filter((el) => isVisible(el));

        const labels: string[] = [];
        const fieldTypes: string[] = [];
        let requiredCount = 0;

        for (const inp of inputs) {
          const el = inp as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
          const type = el.tagName === "TEXTAREA" ? "textarea" : el.tagName === "SELECT" ? "select" : (el as HTMLInputElement).type || "text";
          fieldTypes.push(type);
          if (el.required) requiredCount++;

          let labelText = "";
          if (el.id) {
            const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
            if (lbl) labelText = (lbl.textContent || "").trim();
          }
          if (!labelText) {
            const parentLbl = el.closest("label");
            if (parentLbl) labelText = (parentLbl.textContent || "").trim();
          }
          if (!labelText) {
            labelText = el.getAttribute("aria-label") || (el as HTMLInputElement).placeholder || el.name || type;
          }
          labels.push(labelText.replace(/\s+/g, " ").slice(0, 40));
        }

        const submitBtn = form.querySelector(
          'button[type="submit"], input[type="submit"], button:not([type])'
        ) as HTMLButtonElement | HTMLInputElement | null;
        const hasSubmitButton = Boolean(submitBtn && isVisible(submitBtn));
        const submitText = submitBtn
          ? ((submitBtn.tagName === "INPUT" ? (submitBtn as HTMLInputElement).value : submitBtn.textContent) || "")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 40)
          : null;
        const submitDisabled = Boolean(submitBtn && submitBtn.disabled);

        forms.push({
          index: idx,
          action: form.getAttribute("action"),
          method: (form.getAttribute("method") || "GET").toUpperCase(),
          fieldCount: inputs.length,
          requiredCount,
          fieldTypes,
          labels,
          hasSubmitButton,
          submitText,
          submitDisabled,
          interactiveVerified: false,
        });
      });

      // Links
      const links: Array<{
        href: string;
        text: string;
        tag: string;
        isHeaderOrNav: boolean;
        isCta: boolean;
      }> = [];

      for (const a of Array.from(document.querySelectorAll("a[href]"))) {
        if (!isVisible(a)) continue;
        const rawHref = a.getAttribute("href") || "";
        const resolvedHref =
          rawHref.startsWith("mailto:") ||
          rawHref.startsWith("tel:") ||
          rawHref.startsWith("whatsapp:") ||
          rawHref.startsWith("#") ||
          rawHref.toLowerCase().startsWith("javascript:")
            ? rawHref
            : (a as HTMLAnchorElement).href || rawHref;

        const text = (a.textContent || a.getAttribute("aria-label") || a.getAttribute("title") || "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 80);
        const isHeaderOrNav = Boolean(a.closest("header, nav"));
        const cls = (a.className || "").toString().toLowerCase();
        const isCta =
          cls.includes("btn") ||
          cls.includes("button") ||
          cls.includes("cta") ||
          /\b(contact|book|quote|start|get|hire|call|whatsapp|schedule|buy|order|demo)\b/i.test(text);

        links.push({
          href: resolvedHref,
          text,
          tag: "a",
          isHeaderOrNav,
          isCta,
        });
      }

      return { brokenImages, viewportMeta, forms, links };
    });

    // Gently verify form input interactivity WITHOUT submitting
    const forms: DiscoveredForm[] = domData.forms;
    if (forms.some((f) => f.fieldCount > 0)) {
      try {
        const firstInput = page
          .locator('form input[type="text"]:visible, form input[type="email"]:visible, form input:not([type]):visible, form textarea:visible')
          .first();
        if ((await firstInput.count()) > 0) {
          const orig = await firstInput.inputValue().catch(() => "");
          await firstInput.click({ timeout: 2000 });
          await firstInput.fill("Signoff safe check", { timeout: 2000 });
          const typed = await firstInput.inputValue().catch(() => "");
          // Restore original value immediately — NEVER submit!
          await firstInput.fill(orig, { timeout: 2000 });
          if (typed === "Signoff safe check") {
            const firstUsable = forms.find((f) => f.fieldCount > 0);
            if (firstUsable) firstUsable.interactiveVerified = true;
          }
        }
      } catch {
        // Non-fatal if a form input is covered or custom
      }
    }

    await desktopCtx.close();

    // ─── CONTACT & BOOKING LINK ANALYSIS ───────────────────────────────────
    await emit("contact_links", "Checking WhatsApp, phone, email, and booking links…");
    const discoveredLinks: DiscoveredLink[] = domData.links;
    const contactFindings = analyzeContactLinks(discoveredLinks, finalUrl || report.url);

    // ─── MOBILE PASS (390×844) ─────────────────────────────────────────────
    await emit("mobile_load", "Walking Mobile layout (390×844) for overflow & fit…");
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1 SignoffCheck/1.0",
    });
    const mobilePage = await mobileCtx.newPage();
    await mobilePage.goto(finalUrl, {
      waitUntil: "domcontentloaded",
      timeout: Math.min(12_000, remainingMs()),
    });
    await mobilePage.waitForLoadState("networkidle", { timeout: 2_000 }).catch(() => {});
    await mobilePage.waitForTimeout(250);

    const mobileMetrics = await mobilePage.evaluate(() => {
      const scrollWidth = Math.max(
        document.documentElement.scrollWidth || 0,
        document.body ? document.body.scrollWidth : 0
      );
      const innerWidth = window.innerWidth || 390;
      return {
        scrollWidth,
        innerWidth,
        overflowPx: Math.max(0, Math.round(scrollWidth - innerWidth)),
      };
    });

    const mobileShot = await mobilePage.screenshot({ type: "jpeg", quality: 76, fullPage: false });
    await store.saveScreenshot(report.id, "mobile", mobileShot);
    report.screenshots.mobile = true;
    await mobileCtx.close();

    // Close browser before parallel link HTTP checks to free RAM immediately
    await browser.close();
    browser = null;

    // ─── KEY NAV & CTA LINK HEALTH CHECK ───────────────────────────────────
    await emit("nav_links", "Verifying navigation and primary CTA destinations…");

    const baseParsed = new URL(finalUrl);
    const linkCandidates: Array<{ url: string; label: string; priority: number }> = [];
    const seenUrls = new Set<string>([finalUrl, finalUrl.replace(/\/$/, "")]);

    for (const l of discoveredLinks) {
      if (!l.href || !/^https?:\/\//i.test(l.href)) continue;
      // Skip wa.me / whatsapp.com (validated structurally above; WhatsApp blocks automated HEADs)
      if (/wa\.me|whatsapp\.com/i.test(l.href)) continue;
      try {
        const u = new URL(l.href);
        u.hash = "";
        const norm = u.toString();
        if (seenUrls.has(norm) || seenUrls.has(norm.replace(/\/$/, ""))) continue;
        seenUrls.add(norm);

        const sameOrigin = u.origin === baseParsed.origin;
        let priority = 0;
        if (l.isHeaderOrNav) priority += 3;
        if (l.isCta) priority += 2;
        if (sameOrigin) priority += 1;

        linkCandidates.push({
          url: norm,
          label: l.text || u.pathname || u.hostname,
          priority,
        });
      } catch {
        // skip invalid
      }
    }

    linkCandidates.sort((a, b) => b.priority - a.priority);
    const toCheck = linkCandidates.slice(0, MAX_LINKS_TO_CHECK);
    const checkedLinks = await Promise.all(toCheck.map((c) => checkSingleLink(c)));

    // ─── FINALIZE REPORT ───────────────────────────────────────────────────
    await emit("finalizing", "Assembling client handover proof sheet…");

    const technical: TechnicalDetails = {
      requestedUrl: report.url,
      finalUrl,
      https: finalUrl.startsWith("https://"),
      httpStatus,
      loadTimeMs,
      pageTitle,
      viewportMeta: domData.viewportMeta,
      desktopViewport: { width: 1440, height: 900 },
      mobileViewport: { width: 390, height: 844 },
      mobileScrollWidth: mobileMetrics.scrollWidth,
      mobileOverflowPx: mobileMetrics.overflowPx,
      brokenImageCount: domData.brokenImages.length,
      brokenImages: domData.brokenImages.slice(0, 10),
      consoleErrors,
      pageErrors,
      checkedLinks,
      formsFound: forms.length,
      contactChannelsFound: contactFindings.length,
      durationMs: Date.now() - startedAt,
    };

    const built = buildHandoverChecklist({
      technical,
      forms,
      contactFindings,
      checkedLinks,
    });

    report.finalUrl = finalUrl;
    report.technical = technical;
    report.contactFindings = contactFindings;
    report.forms = forms;
    report.checklist = built.checklist;
    report.verdict = built.verdict;
    report.verdictHeadline = built.verdictHeadline;
    report.verdictSummary = built.verdictSummary;
    report.status = "complete";
    report.completedAt = new Date().toISOString();

    await emit("complete", "Handover proof ready.");
    return report;
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const friendly =
      rawMsg.includes("Timeout") || rawMsg.includes("timeout")
        ? "The website took too long to respond (over 45 seconds). Check that the URL is live and reachable."
        : rawMsg.includes("ERR_NAME_NOT_RESOLVED")
        ? "Could not find that domain. Double-check the URL spelling."
        : rawMsg.includes("ERR_CERT") || rawMsg.includes("SSL")
        ? "The website has an invalid SSL/HTTPS certificate that browsers reject."
        : rawMsg.slice(0, 260);

    report.status = "error";
    report.errorMessage = friendly;
    report.completedAt = new Date().toISOString();
    await emit("error", friendly);
    return report;
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}
