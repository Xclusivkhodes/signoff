import type { CheckStatus, Report } from "./types.js";
import { formatLoadDelta, type ReportComparison } from "./compare.js";
import { buildEmailShareUrl, buildHandoverMessage, buildWhatsAppShareUrl } from "./handover.js";

function esc(value: string | number | null | undefined): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatUtc(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

function badgeLabel(status: CheckStatus): string {
  if (status === "pass") return "PASS";
  if (status === "warn") return "WARNING";
  return "NEEDS FIX";
}

const BRAND_MARK_SVG = `<svg width="26" height="26" viewBox="0 0 48 48" fill="none" aria-hidden="true">
  <path d="M30 6 H6 V42 H42 V22" stroke="#141413" stroke-width="4" stroke-linecap="square" stroke-linejoin="miter"/>
  <path d="M14.5 24.5 L21.5 31.5 L42.5 10.5" stroke="#C8321E" stroke-width="4.6" stroke-linecap="square" stroke-linejoin="miter"/>
  <rect x="33" y="33" width="4" height="4" fill="#141413"/>
</svg>`;

function layout(opts: {
  title: string;
  description: string;
  telemetryHtml: string;
  ogTitle?: string;
  ogDescription?: string;
  topRight?: string;
  body: string;
}): string {
  // Merry Shipmas user counter: always present on every page (landing, report, 404).
  const counterScript = '<script src="https://app.merryshipmas.com/u.js" data-project="signoff" defer></script>';
  const telemetrySlot = counterScript + (opts.telemetryHtml ? "\n  " + opts.telemetryHtml : "");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(opts.title)}</title>
  <meta name="description" content="${esc(opts.description)}" />
  <meta property="og:title" content="${esc(opts.ogTitle || opts.title)}" />
  <meta property="og:description" content="${esc(opts.ogDescription || opts.description)}" />
  <meta property="og:type" content="website" />
  <meta property="og:image" content="https://signoff-liart.vercel.app/og-image.png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:image" content="https://signoff-liart.vercel.app/og-image.png" />
  <meta name="theme-color" content="#F2EFE9" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;1,6..72,400;1,6..72,500&family=Schibsted+Grotesk:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <link rel="icon" type="image/svg+xml" href="/icon.svg" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <link rel="stylesheet" href="/public/styles.css" />
  ${telemetrySlot}
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <a class="brand" href="/">
        <span class="brand-mark">${BRAND_MARK_SVG}</span>
        <span class="brand-name">Signoff</span>
        <span class="brand-tag">Client Handover Proof</span>
      </a>
      <div class="topbar-meta">
        ${opts.topRight || '<a class="topbar-link" href="#how-it-works">How it works</a>'}
      </div>
    </div>
  </header>
  <main class="container">
    ${opts.body}
  </main>
</body>
</html>`;
}

export function renderHomePage(opts: { telemetryHtml: string }): string {
  const body = `
    <section class="hero">
      <h1>Prove a client's website <em>works</em> before you hand over the keys.</h1>
      <p class="lead">
        Paste any live website URL. Signoff opens a real browser on desktop and mobile, safely checks customer flows
        (contact forms without submitting, WhatsApp &amp; booking links, key pages), and builds a shareable sign-off sheet with live screenshots.
      </p>
    </section>

    <section class="sheet sheet-pad">
      <form id="checkForm" class="runner-form" novalidate>
        <div class="field">
          <label for="urlInput">Live Website URL</label>
          <div class="url-bar">
            <input
              id="urlInput"
              name="url"
              type="url"
              class="input input-mono"
              placeholder="https://your-client-site.com"
              autocomplete="url"
              required
            />
            <button id="runBtn" type="submit" class="btn btn-primary">Run handover check</button>
          </div>
        </div>

        <div class="field-row-2">
          <div class="field">
            <label for="clientName">Client name <span>(optional — shown on proof sheet)</span></label>
            <input id="clientName" name="clientName" type="text" class="input" placeholder="e.g., Accra Dental Studio" maxlength="80" />
          </div>
          <div class="field">
            <label for="preparedBy">Prepared by <span>(optional — your name or studio)</span></label>
            <input id="preparedBy" name="preparedBy" type="text" class="input" placeholder="e.g., Felix Gbewonyo" maxlength="80" />
          </div>
        </div>

        <div class="quick-try">
          <span>Try a real live site right now:</span>
          <button type="button" class="chip" data-url="https://xclusivs.vercel.app" data-client="Xclusiv Portfolio">
            xclusivs.vercel.app <span class="chip-tag">Live check</span>
          </button>
          <button type="button" class="chip" data-url="https://cal.com" data-client="Cal.com">
            cal.com <span class="chip-tag">Live check</span>
          </button>
        </div>
      </form>

      <div id="errorBox" class="alert-error" role="alert"></div>

      <div id="progressPanel" class="progress-panel" aria-live="polite">
        <div class="progress-head">
          <div class="progress-title">
            <span class="spinner" id="progressSpinner"></span>
            <span id="progressHeadline">Running live browser walkthrough…</span>
          </div>
          <span class="progress-timer" id="progressTimer">0.0s</span>
        </div>
        <ul class="progress-steps" id="progressSteps"></ul>
      </div>
    </section>

    <section id="how-it-works" class="spec-grid">
      <article class="spec-card">
        <h3>Desktop &amp; Mobile Screenshots</h3>
        <p>Loads the real site at 1440×900 and 390×844, flags sideways mobile overflow, broken images, HTTPS issues, and runtime errors.</p>
      </article>
      <article class="spec-card">
        <h3>Forms Verified — Never Submitted</h3>
        <p>Inspects visible contact and quote forms, confirms fields accept typing and have a live submit button, and stops strictly before submit.</p>
      </article>
      <article class="spec-card">
        <h3>WhatsApp, Booking &amp; Approval</h3>
        <p>Validates WhatsApp, tap-to-call, email, booking CTAs, and menu links, then gives your client a clean link to review and sign off.</p>
      </article>
    </section>

    <footer class="footnote">
      <span>100% live browser checks · Zero cached demo data · No login required</span>
      <span>Built for agencies, freelancers &amp; website fixers</span>
    </footer>

    <script>
      (function () {
        const form = document.getElementById("checkForm");
        const urlInput = document.getElementById("urlInput");
        const clientInput = document.getElementById("clientName");
        const preparedInput = document.getElementById("preparedBy");
        const runBtn = document.getElementById("runBtn");
        const errorBox = document.getElementById("errorBox");
        const progressPanel = document.getElementById("progressPanel");
        const progressSteps = document.getElementById("progressSteps");
        const progressTimer = document.getElementById("progressTimer");
        const progressHeadline = document.getElementById("progressHeadline");

        let timerInterval = null;
        let pollInterval = null;
        let eventSource = null;

        function showError(msg) {
          errorBox.textContent = msg;
          errorBox.classList.add("visible");
        }

        function clearError() {
          errorBox.textContent = "";
          errorBox.classList.remove("visible");
        }

        function stopStreams() {
          if (timerInterval) clearInterval(timerInterval);
          if (pollInterval) clearInterval(pollInterval);
          if (eventSource) eventSource.close();
          timerInterval = null;
          pollInterval = null;
          eventSource = null;
        }

        const seenPhases = new Set();
        function renderStep(phase, label) {
          if (seenPhases.has(phase + ":" + label)) return;
          seenPhases.add(phase + ":" + label);
          const prev = progressSteps.querySelectorAll("li.current");
          prev.forEach((el) => {
            el.classList.remove("current");
            el.classList.add("done");
            const mark = el.querySelector(".step-mark");
            if (mark) mark.textContent = "✓";
          });
          const li = document.createElement("li");
          li.className = phase === "complete" ? "done" : "current";
          const mark = document.createElement("span");
          mark.className = "step-mark";
          mark.textContent = phase === "complete" ? "✓" : "→";
          const text = document.createElement("span");
          text.textContent = label;
          li.appendChild(mark);
          li.appendChild(text);
          progressSteps.appendChild(li);
          progressHeadline.textContent = label;
        }

        // Stage hints shown while the single JSON request runs (no SSE needed,
        // so this works identically on serverless hosts and locally).
        const STAGES = [
          [0, "connecting", "Opening live browser session…"],
          [1200, "desktop_load", "Loading live site on Desktop (1440×900)…"],
          [3800, "forms_check", "Inspecting contact forms safely (stopping before submit)…"],
          [5200, "contact_links", "Checking WhatsApp, phone, email, and booking links…"],
          [6400, "mobile_load", "Walking Mobile layout (390×844) for overflow & fit…"],
          [8600, "nav_links", "Verifying navigation and primary CTA destinations…"],
          [10500, "finalizing", "Assembling client handover proof sheet…"],
        ];
        let stageInterval = null;

        async function startCheck(url, clientName, preparedBy) {
          clearError();
          stopStreams();
          seenPhases.clear();
          progressSteps.innerHTML = "";
          runBtn.disabled = true;
          runBtn.textContent = "Checking live site…";
          progressPanel.classList.add("visible");

          const started = Date.now();
          timerInterval = setInterval(() => {
            progressTimer.textContent = ((Date.now() - started) / 1000).toFixed(1) + "s";
          }, 150);
          let stageIdx = 0;
          const advanceStages = () => {
            const elapsed = Date.now() - started;
            while (stageIdx < STAGES.length && elapsed >= STAGES[stageIdx][0]) {
              renderStep(STAGES[stageIdx][1], STAGES[stageIdx][2]);
              stageIdx++;
            }
          };
          advanceStages();
          stageInterval = setInterval(advanceStages, 250);

          const reset = () => {
            stopStreams();
            if (stageInterval) clearInterval(stageInterval);
            stageInterval = null;
            progressPanel.classList.remove("visible");
            runBtn.disabled = false;
            runBtn.textContent = "Run handover check";
          };

          try {
            const res = await fetch("/api/check", {
              method: "POST",
              headers: { "Content-Type": "application/json", Accept: "application/json" },
              body: JSON.stringify({ url, clientName, preparedBy }),
            });
            let data = null;
            try {
              data = await res.json();
            } catch {
              data = null;
            }
            if (!res.ok || !data || data.status !== "complete") {
              const msg =
                (data && data.error) ||
                (res.status === 504 || res.status === 502
                  ? "The check took too long or the server was unavailable. Please try again."
                  : "Could not complete the check (HTTP " + res.status + ").");
              reset();
              showError(msg);
              return;
            }
            renderStep("complete", "Handover proof ready — opening sheet…");
            stopStreams();
            if (stageInterval) clearInterval(stageInterval);
            window.location.href = data.reportUrl || data.url || ("/r/" + data.id);
          } catch (err) {
            reset();
            showError(err && err.message ? err.message : "Something went wrong.");
          }
        }

        form.addEventListener("submit", (e) => {
          e.preventDefault();
          const url = urlInput.value.trim();
          if (!url) {
            showError("Enter a live website URL to check.");
            urlInput.focus();
            return;
          }
          startCheck(url, clientInput.value.trim(), preparedInput.value.trim());
        });

        document.querySelectorAll(".chip[data-url]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const u = btn.getAttribute("data-url") || "";
            const c = btn.getAttribute("data-client") || "";
            urlInput.value = u;
            if (!clientInput.value.trim() && c) clientInput.value = c;
            startCheck(u, clientInput.value.trim(), preparedInput.value.trim());
          });
        });
      })();
    </script>
  `;

  return layout({
    title: "Signoff — Client Handover Proof",
    description:
      "Run a live desktop and mobile browser walkthrough on any client website and share a plain-English handover sign-off sheet with real screenshots.",
    telemetryHtml: opts.telemetryHtml,
    body,
  });
}

/** v3: editorial "Re-check comparison" strip, only rendered for re-run reports. */
export function renderComparisonStrip(c: ReportComparison): string {
  const stats: string[] = [];
  stats.push(
    '<div class="recheck-stat"><div class="meta-label">Issues fixed</div><div class="recheck-num ' +
      (c.fixedCount > 0 ? "good" : "") + '">' + c.fixedCount + "</div></div>"
  );
  stats.push(
    '<div class="recheck-stat"><div class="meta-label">New issues</div><div class="recheck-num ' +
      (c.newCount > 0 ? "bad" : "") + '">' + c.newCount + "</div></div>"
  );
  const load = formatLoadDelta(c.loadTime);
  if (load && c.loadTime) {
    const tone = c.loadTime.deltaMs < 0 ? "good" : c.loadTime.deltaMs > 0 ? "warn" : "";
    stats.push('<div class="recheck-stat"><div class="meta-label">Desktop load time</div><div class="recheck-num mono ' + tone + '">' + esc(load) + "</div></div>");
  }
  const list =
    c.changes.length === 0
      ? '<p class="recheck-empty">No change in verdict, checklist results, contact links, or checked link statuses since the previous proof sheet.</p>'
      : '<ul class="recheck-list">' +
        c.changes
          .slice(0, 14)
          .map(
            (ch) =>
              '<li><span class="recheck-tag ' + esc(ch.tone) + '">' + esc(ch.tag) + "</span><span>" + esc(ch.text) + "</span></li>"
          )
          .join("") +
        (c.changes.length > 14 ? '<li><span class="recheck-tag neutral">More</span><span>' + (c.changes.length - 14) + " further changes not listed.</span></li>" : "") +
        "</ul>";
  return (
    '<section class="recheck-strip" id="recheckComparison" aria-label="Re-check comparison">' +
    '<div class="recheck-head"><div><div class="recheck-kicker">Re-check comparison</div>' +
    '<div class="recheck-sub">This proof sheet compared with the previous check' +
    (c.previousCheckedAt ? " from " + esc(formatUtc(c.previousCheckedAt)) : "") +
    "</div></div>" +
    '<a class="recheck-prev mono" href="/r/' + esc(c.previousId) + '">← Previous proof sheet #' + esc(c.previousProofCode) + "</a></div>" +
    '<div class="recheck-stats">' + stats.join("") + "</div>" +
    list +
    "</section>"
  );
}

export function renderReportPage(opts: {
  report: Report;
  baseUrl: string;
  telemetryHtml: string;
  comparison?: ReportComparison | null;
}): string {
  const { report, baseUrl } = opts;

  if (report.status === "running") {
    const stepsHtml = report.progress
      .map((s) => `<li><span>→</span><span>${esc(s.label)}</span></li>`)
      .join("");
    return layout({
      title: `Checking ${report.url} — Signoff`,
      description: "Live browser handover check in progress.",
      telemetryHtml: opts.telemetryHtml,
      topRight: `<span>${esc(report.proofCode)}</span>`,
      body: `
        <section class="sheet sheet-pad">
          <p class="kicker"><span class="kicker-dot"></span> Live check in progress</p>
          <h1 style="font-size:26px;">Walking ${esc(report.url)}</h1>
          <p class="lead">This page will refresh automatically the moment screenshots and flow checks finish.</p>
          <div class="progress-panel visible" style="margin-top:20px;">
            <ul class="progress-steps">${stepsHtml}</ul>
          </div>
        </section>
        <script>
          setInterval(async () => {
            try {
              const r = await fetch("/api/checks/${esc(report.id)}");
              if (!r.ok) return;
              const d = await r.json();
              if (d.status !== "running") window.location.reload();
            } catch {}
          }, 1500);
        </script>
      `,
    });
  }

  if (report.status === "error") {
    return layout({
      title: `Check failed — Signoff`,
      description: "The handover check could not reach this website.",
      telemetryHtml: opts.telemetryHtml,
      topRight: `<a class="topbar-link" href="/">New check</a>`,
      body: `
        <section class="sheet sheet-pad">
          <div class="verdict-pill attention">CHECK COULD NOT COMPLETE</div>
          <h1 style="font-size:26px;">Could not verify ${esc(report.url)}</h1>
          <p class="lead" style="margin-bottom:20px;">${esc(report.errorMessage || "The website could not be loaded.")}</p>
          <a href="/" class="btn btn-primary">Try another URL</a>
        </section>
      `,
    });
  }

  const verdict = report.verdict === "ready" ? "ready" : "attention";
  const verdictLabel =
    verdict === "ready" ? "READY FOR CLIENT HANDOVER" : "NEEDS ATTENTION BEFORE HANDOVER";
  const shareUrl = `${baseUrl}/r/${report.id}`;
  const tech = report.technical;

  const forms = report.forms;
  const formsHtml = !forms
    ? '<p class="evidence-empty">Form-by-form details were not recorded on this earlier proof sheet. Re-run the check to capture them.</p>'
    : forms.filter((f) => f.fieldCount > 0).length === 0
    ? '<p class="evidence-empty">No visible contact, quote, or booking form on this page. Nothing was submitted.</p>'
    : '<div class="evidence-rows">' +
      forms
        .filter((f) => f.fieldCount > 0)
        .map((f, i) => {
          const fields = f.labels.filter(Boolean);
          const chips = (fields.length ? fields : f.fieldTypes).map((l) => '<span class="field-chip">' + esc(l) + "</span>").join("");
          const submit = f.hasSubmitButton
            ? "“" + esc(f.submitText || "Submit") + "” button " + (f.submitDisabled ? "is disabled" : "is present")
            : "no visible submit button";
          const badge = f.interactiveVerified
            ? "Verified interactively · 0 submissions sent"
            : "Inspected · 0 submissions sent";
          return (
            '<div class="evidence-row">' +
            '<div class="evidence-main"><div class="evidence-name">Form ' + (i + 1) + " · " + f.fieldCount + " visible field" + (f.fieldCount === 1 ? "" : "s") +
            (f.requiredCount ? " · " + f.requiredCount + " required" : "") + '</div><div class="field-chips">' + chips + '</div><div class="evidence-sub">' + submit + "</div></div>" +
            '<span class="mini-badge ' + (f.hasSubmitButton && !f.submitDisabled ? "ok" : "bad") + '">' + badge + "</span>" +
            "</div>"
          );
        })
        .join("") +
      "</div>";

  const kindLabel: Record<string, string> = { whatsapp: "WhatsApp", phone: "Phone", email: "Email", booking: "Booking" };
  const contactsHtml =
    report.contactFindings.length === 0
      ? '<p class="evidence-empty">No WhatsApp, phone, email, or booking links detected on this page.</p>'
      : '<div class="evidence-rows">' +
        report.contactFindings
          .slice(0, 12)
          .map(
            (c) =>
              '<div class="evidence-row">' +
              '<div class="evidence-main"><div class="evidence-name"><span class="kind-tag">' + esc(kindLabel[c.kind] || c.kind) + "</span> " + esc(c.label || "Link") + '</div><div class="evidence-sub mono">' + esc(c.target) + "</div></div>" +
              '<span class="badge badge-' + esc(c.status) + ' evidence-badge">' + badgeLabel(c.status) + "</span>" +
              "</div>"
          )
          .join("") +
        "</div>";

  const linkClass = (l: { status: number | null; ok: boolean }) => {
    if (l.status === null) return "bad";
    if (l.status >= 200 && l.status < 300) return "ok";
    if (l.status >= 300 && l.status < 400) return "mid";
    if (l.status === 999 && l.ok) return "mid";
    return "bad";
  };
  const linksHtml =
    !tech || tech.checkedLinks.length === 0
      ? '<p class="evidence-empty">No separate navigation or CTA destinations needed checking (single-page layout or same-page anchors).</p>'
      : '<table class="evidence-table"><thead><tr><th>Link</th><th>Destination</th><th>Status</th></tr></thead><tbody>' +
        tech.checkedLinks
          .map(
            (l) =>
              "<tr><td>" + esc(l.label.slice(0, 48)) + '</td><td class="mono dest">' + esc(l.url) + '</td><td><span class="status-code ' + linkClass(l) + '">' +
              (l.status !== null ? "HTTP " + l.status : esc(l.error || "Unreachable")) +
              "</span></td></tr>"
          )
          .join("") +
        "</tbody></table>";

  const evidenceHtml =
    '<div class="evidence-block"><h3 class="evidence-heading">Forms inspected <span>Never submitted</span></h3>' + formsHtml + "</div>" +
    '<div class="evidence-block"><h3 class="evidence-heading">WhatsApp, phone, email &amp; booking links</h3>' + contactsHtml + "</div>" +
    '<div class="evidence-block"><h3 class="evidence-heading">Navigation &amp; CTA links checked <span>Up to 12</span></h3>' + linksHtml + "</div>";

  const checklistHtml = report.checklist
    .map((item) => {
      const evidenceHtml = item.evidence.map((e) => `<li>${esc(e)}</li>`).join("");
      return `
        <div class="check-row">
          <div>
            <span class="badge badge-${esc(item.status)}">${badgeLabel(item.status)}</span>
          </div>
          <div>
            <div class="check-cat">${esc(item.category)}</div>
            <h3 class="check-title">${esc(item.title)}</h3>
            <p class="check-summary">${esc(item.summary)}</p>
            <ul class="evidence-list">${evidenceHtml}</ul>
          </div>
        </div>
      `;
    })
    .join("");

  const approvalHtml = report.approval
    ? `
      <div class="signoff-stamped" id="signoffArea">
        <div class="signoff-stamp-tag">✓ CLIENT HANDOVER APPROVED</div>
        <h3>Signed off by ${esc(report.approval.approverName)}</h3>
        <p style="font-family:var(--font-mono);font-size:12px;">Recorded ${esc(formatUtc(report.approval.approvedAt))}</p>
        ${report.approval.note ? `<p style="margin-top:10px;color:var(--ink);">“${esc(report.approval.note)}”</p>` : ""}
      </div>
    `
    : `
      <div class="signoff-box" id="signoffArea">
        <h3 style="font-family:var(--font-display);font-size:18px;margin:0 0 4px;">Client Sign-Off</h3>
        <p style="font-size:14px;color:var(--muted);margin:0 0 16px;">
          Reviewed the screenshots and checks above? Enter your name below to record your handover approval with a UTC timestamp.
        </p>
        <form id="approveForm" class="runner-form">
          <div class="field-row-2">
            <div class="field">
              <label for="approverName">Your full name</label>
              <input id="approverName" name="approverName" type="text" class="input" placeholder="e.g., Ama Mensah" required maxlength="120" />
            </div>
            <div class="field">
              <label for="approverNote">Note or feedback <span>(optional)</span></label>
              <input id="approverNote" name="note" type="text" class="input" placeholder="Looks great — ready to launch." maxlength="600" />
            </div>
          </div>
          <div>
            <button type="submit" id="approveBtn" class="btn btn-approve">Approve handover</button>
          </div>
        </form>
        <div id="approveError" class="alert-error" role="alert"></div>
      </div>
    `;

  const checkedLinksRows =
    tech && tech.checkedLinks.length > 0
      ? tech.checkedLinks
          .map(
            (l) => `
          <tr>
            <td>${esc(l.label.slice(0, 42))}</td>
            <td style="word-break:break-all;">${esc(l.url)}</td>
            <td style="color:${l.ok ? "var(--pass)" : "var(--fail)"};font-weight:600;">
              ${l.status ? "HTTP " + l.status : esc(l.error || "Error")}
            </td>
          </tr>
        `
          )
          .join("")
      : '<tr><td colspan="3">No external or subpage links required HTTP checks.</td></tr>';

  const errorLogHtml =
    tech && (tech.pageErrors.length > 0 || tech.consoleErrors.length > 0)
      ? `
        <div>
          <div style="margin-bottom:6px;color:var(--ink);font-weight:600;">Browser Errors Captured</div>
          <ul style="margin:0;padding-left:18px;color:var(--fail);">
            ${[...tech.pageErrors, ...tech.consoleErrors].slice(0, 8).map((e) => `<li>${esc(e)}</li>`).join("")}
          </ul>
        </div>
      `
      : "";

  const displayHost = (() => {
    try {
      return new URL(report.finalUrl || report.url).hostname;
    } catch {
      return report.url;
    }
  })();

    const handoverMessage = buildHandoverMessage(report, shareUrl);
  const whatsAppUrl = buildWhatsAppShareUrl(handoverMessage);
  const emailUrl = buildEmailShareUrl(report, handoverMessage);

const body = `
    <article class="proof-sheet">
      <div class="proof-banner ${verdict}">
        <div>
          <div class="verdict-pill ${verdict}">${verdictLabel}</div>
          <h1 class="proof-title">${esc(report.verdictHeadline || verdictLabel)}</h1>
          <p class="proof-sub">${esc(report.verdictSummary || "")}</p>
          <div class="proof-url">
            Verified URL:
            <a href="${esc(report.finalUrl || report.url)}" target="_blank" rel="noopener noreferrer">${esc(report.finalUrl || report.url)}</a>
          </div>
        </div>
        <div class="proof-actions no-print">
          <button type="button" id="copyLinkBtn" class="btn btn-secondary" data-url="${esc(shareUrl)}">Copy client link</button>
          <button type="button" id="printBtn" class="btn btn-secondary">Print / Save PDF</button>
          <button type="button" id="rerunBtn" class="btn btn-secondary" data-url="${esc(report.url)}" data-client="${esc(report.clientName)}" data-prepared="${esc(report.preparedBy)}" data-prev="${esc(report.id)}">Re-run check</button>
          <a href="/" class="btn btn-secondary">New check</a>
        </div>
      </div>

      <div class="meta-strip">
        <div class="meta-cell">
          <div class="meta-label">Proof ID</div>
          <div class="meta-value mono">#${esc(report.proofCode)}</div>
        </div>
        <div class="meta-cell">
          <div class="meta-label">Verified At</div>
          <div class="meta-value mono">${esc(formatUtc(report.completedAt || report.createdAt))}</div>
        </div>
        <div class="meta-cell">
          <div class="meta-label">Prepared For</div>
          <div class="meta-value">${esc(report.clientName || displayHost)}</div>
        </div>
        <div class="meta-cell">
          <div class="meta-label">Prepared By</div>
          <div class="meta-value">${esc(report.preparedBy || "Signoff Live Check")}</div>
        </div>
      </div>

      ${opts.comparison ? renderComparisonStrip(opts.comparison) : ""}

      <section class="share-strip no-print" id="shareStrip">
        <div class="share-copy">
          <div class="share-title">Share with client</div>
          <p class="share-text" id="handoverMessage">${esc(handoverMessage)}</p>
        </div>
        <div class="share-actions">
          <button type="button" id="copyMessageBtn" class="btn btn-secondary">Copy handover message</button>
          <a class="btn btn-secondary" id="whatsAppShare" href="${esc(whatsAppUrl)}" target="_blank" rel="noopener noreferrer">Send on WhatsApp</a>
          <a class="btn btn-secondary" id="emailShare" href="${esc(emailUrl)}">Send by email</a>
        </div>
      </section>

      <section class="section">
        <div class="section-head">
          <h2 class="section-title">Live Visual Proof</h2>
          <span class="section-note">Captured during this check · Click either screenshot to enlarge</span>
        </div>
        <div class="shots-grid">
          <figure class="shot-frame" data-lightbox="/api/screenshots/${esc(report.id)}/desktop" data-caption="Desktop · 1440×900 — ${esc(report.finalUrl || report.url)}" style="margin:0;">
            <div class="shot-bar">
              <span>DESKTOP VIEW</span>
              <span>1440 × 900</span>
            </div>
            <img src="/api/screenshots/${esc(report.id)}/desktop" alt="Live desktop screenshot of ${esc(displayHost)}" loading="eager" />
          </figure>
          <figure class="shot-frame" data-lightbox="/api/screenshots/${esc(report.id)}/mobile" data-caption="Mobile · 390×844 — ${esc(report.finalUrl || report.url)}" style="margin:0;">
            <div class="shot-bar">
              <span>MOBILE VIEW</span>
              <span>390 × 844</span>
            </div>
            <img src="/api/screenshots/${esc(report.id)}/mobile" alt="Live mobile screenshot of ${esc(displayHost)}" loading="eager" />
          </figure>
        </div>
      </section>

      <section class="section">
        <div class="section-head">
          <h2 class="section-title">Customer Flow Checklist</h2>
          <span class="section-note">Plain-English verification · Forms never submitted</span>
        </div>
        <div class="checklist">
          ${checklistHtml}
        </div>
      </section>

      <section class="section" id="evidenceBreakdown">
        <div class="section-head">
          <h2 class="section-title">Customer-Flow Evidence</h2>
          <span class="section-note">Every form, contact button, and link checked in this run</span>
        </div>
        ${evidenceHtml}
      </section>

      <section class="section">
        <div class="section-head">
          <h2 class="section-title">Handover Approval</h2>
          <span class="section-note">Share this page with your client for permanent sign-off</span>
        </div>
        ${approvalHtml}
      </section>

      ${
        tech
          ? `
      <section class="section">
        <details class="tech-drawer">
          <summary>
            <span>Technical details for developers</span>
            <span>HTTP ${esc(tech.httpStatus ?? "—")} · ${(tech.loadTimeMs / 1000).toFixed(2)}s load · ${tech.checkedLinks.length} links checked ▾</span>
          </summary>
          <div class="tech-body">
            <div class="tech-grid">
              <div class="tech-kv"><span>HTTP Status</span><strong>${esc(tech.httpStatus ?? "—")} (${tech.https ? "HTTPS" : "HTTP"})</strong></div>
              <div class="tech-kv"><span>Desktop Load Time</span><strong>${tech.loadTimeMs} ms</strong></div>
              <div class="tech-kv"><span>Mobile Width / Overflow</span><strong>${tech.mobileScrollWidth}px (+${tech.mobileOverflowPx}px)</strong></div>
              <div class="tech-kv"><span>Broken Visible Images</span><strong>${tech.brokenImageCount}</strong></div>
              <div class="tech-kv"><span>Console / Page Errors</span><strong>${tech.consoleErrors.length} / ${tech.pageErrors.length}</strong></div>
              <div class="tech-kv"><span>Total Walkthrough Time</span><strong>${(tech.durationMs / 1000).toFixed(1)} s</strong></div>
            </div>
            ${errorLogHtml}
            <div>
              <div style="margin-bottom:6px;color:var(--ink);font-weight:600;">Checked Navigation &amp; CTA Links</div>
              <table class="tech-table">
                <thead>
                  <tr><th>Label</th><th>Destination</th><th>Result</th></tr>
                </thead>
                <tbody>${checkedLinksRows}</tbody>
              </table>
            </div>
          </div>
        </details>
      </section>
      `
          : ""
      }
    </article>

    <div class="lightbox" id="lightbox" role="dialog" aria-modal="true" aria-label="Enlarged screenshot">
      <div class="lightbox-inner">
        <div class="lightbox-bar">
          <span id="lightboxCaption"></span>
          <button type="button" id="lightboxClose" class="btn btn-secondary" style="height:28px;padding:0 10px;font-size:12px;">Close</button>
        </div>
        <img id="lightboxImg" class="lightbox-img" src="" alt="Enlarged live screenshot" />
      </div>
    </div>

    <script>
      (function () {
        const copyBtn = document.getElementById("copyLinkBtn");
        if (copyBtn) {
          copyBtn.addEventListener("click", async () => {
            const url = window.location.href;
            try {
              await navigator.clipboard.writeText(url);
              copyBtn.textContent = "Copied client link";
              setTimeout(() => { copyBtn.textContent = "Copy client link"; }, 2000);
            } catch {
              window.prompt("Copy this client link:", url);
            }
          });
        }

        const copyMessageBtn = document.getElementById("copyMessageBtn");
        const messageEl = document.getElementById("handoverMessage");
        if (copyMessageBtn && messageEl) {
          copyMessageBtn.addEventListener("click", async () => {
            const text = messageEl.textContent || "";
            try {
              await navigator.clipboard.writeText(text);
              copyMessageBtn.textContent = "Copied message";
              setTimeout(() => { copyMessageBtn.textContent = "Copy handover message"; }, 2000);
            } catch {
              window.prompt("Copy this handover message:", text);
            }
          });
        }

        const rerunBtn = document.getElementById("rerunBtn");
        if (rerunBtn) {
          rerunBtn.addEventListener("click", async () => {
            const original = rerunBtn.textContent;
            rerunBtn.disabled = true;
            const started = Date.now();
            const tick = setInterval(() => {
              rerunBtn.textContent = "Re-running… " + ((Date.now() - started) / 1000).toFixed(0) + "s";
            }, 500);
            rerunBtn.textContent = "Re-running… 0s";
            try {
              const r = await fetch("/api/check", {
                method: "POST",
                headers: { "Content-Type": "application/json", Accept: "application/json" },
                body: JSON.stringify({
                  url: rerunBtn.getAttribute("data-url") || "",
                  clientName: rerunBtn.getAttribute("data-client") || "",
                  preparedBy: rerunBtn.getAttribute("data-prepared") || "",
                  previousReportId: rerunBtn.getAttribute("data-prev") || "",
                }),
              });
              const d = await r.json().catch(() => null);
              if (!r.ok || !d || !d.id) throw new Error((d && d.error) || "Could not re-run the check.");
              clearInterval(tick);
              rerunBtn.textContent = "Opening fresh proof…";
              window.location.href = d.reportUrl || ("/r/" + d.id);
            } catch (err) {
              clearInterval(tick);
              rerunBtn.disabled = false;
              rerunBtn.textContent = original;
              window.alert(err && err.message ? err.message : "Could not re-run the check.");
            }
          });
        }

        const printBtn = document.getElementById("printBtn");
        if (printBtn) {
          printBtn.addEventListener("click", () => window.print());
        }

        // Lightbox
        const lightbox = document.getElementById("lightbox");
        const lightboxImg = document.getElementById("lightboxImg");
        const lightboxCaption = document.getElementById("lightboxCaption");
        const lightboxClose = document.getElementById("lightboxClose");

        document.querySelectorAll("[data-lightbox]").forEach((el) => {
          el.addEventListener("click", () => {
            lightboxImg.src = el.getAttribute("data-lightbox") || "";
            lightboxCaption.textContent = el.getAttribute("data-caption") || "";
            lightbox.classList.add("open");
          });
        });

        function closeLb() { lightbox.classList.remove("open"); }
        if (lightboxClose) lightboxClose.addEventListener("click", closeLb);
        if (lightbox) {
          lightbox.addEventListener("click", (e) => { if (e.target === lightbox) closeLb(); });
        }
        document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeLb(); });

        // Client Approval
        const approveForm = document.getElementById("approveForm");
        const approveBtn = document.getElementById("approveBtn");
        const approveError = document.getElementById("approveError");
        if (approveForm) {
          approveForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            approveError.classList.remove("visible");
            const approverName = document.getElementById("approverName").value.trim();
            const note = document.getElementById("approverNote").value.trim();
            if (approverName.length < 2) {
              approveError.textContent = "Please enter your name to sign off.";
              approveError.classList.add("visible");
              return;
            }
            approveBtn.disabled = true;
            approveBtn.textContent = "Recording approval…";
            try {
              const r = await fetch("/api/checks/${esc(report.id)}/approve", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ approverName, note }),
              });
              const d = await r.json();
              if (!r.ok) throw new Error(d.error || "Could not record approval.");
              window.location.reload();
            } catch (err) {
              approveError.textContent = err && err.message ? err.message : "Could not record approval.";
              approveError.classList.add("visible");
              approveBtn.disabled = false;
              approveBtn.textContent = "Approve handover";
            }
          });
        }
      })();
    </script>
  `;

  return layout({
    title: `${report.clientName || displayHost} — Handover Proof #${report.proofCode} · Signoff`,
    description: `${report.verdictHeadline || "Handover Proof"} for ${report.finalUrl || report.url}. Verified with live desktop & mobile screenshots.`,
    telemetryHtml: opts.telemetryHtml,
    topRight: `<span>#${esc(report.proofCode)}</span><a class="topbar-link" href="/">New check</a>`,
    body,
  });
}

export function renderNotFoundPage(opts: { telemetryHtml: string }): string {
  return layout({
    title: "Proof sheet not found — Signoff",
    description: "This handover proof link was not found.",
    telemetryHtml: opts.telemetryHtml,
    topRight: '<a class="topbar-link" href="/">New check</a>',
    body: `
      <section class="sheet sheet-pad">
        <p class="kicker">404 · Not found</p>
        <h1 style="font-size:26px;">We couldn't find that proof sheet.</h1>
        <p class="lead" style="margin-bottom:20px;">Check the link you were sent, or run a fresh live handover check right now.</p>
        <a href="/" class="btn btn-primary">Run a new handover check</a>
      </section>
    `,
  });
}
