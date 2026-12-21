# Signoff — Client Handover Proof

**Prove a client's website works before you hand over the keys.**

Signoff runs a real headless Chromium browser walkthrough on any live public website across **Desktop (1440×900)** and **Mobile (390×844)**, verifies real customer flows without ever submitting a form, and generates a clean, shareable client sign-off proof sheet (`/r/:id`) with live screenshots and timestamped client approval.

- **Live App (no login required):** (Vercel deployment URL)
- **Built for:** Agencies, freelancers, and website fixers handing off client sites.

## What Signoff Checks (100% Live — Zero Fake/Cached Data)

1. **First Impression & Security:** Verifies HTTPS/SSL, HTTP status, load time, visible broken images, and browser console/page errors.
2. **Mobile Readiness (390×844):** Loads the live site in a mobile viewport and measures horizontal overflow (`scrollWidth` vs `innerWidth`) and viewport meta configuration.
3. **Contact / Quote / Booking Forms (Safe — Never Submitted):** Discovers visible forms, inspects labels and submit buttons, tests input typing interactivity, clears the input back, and **stops strictly before submit** so no client inbox is ever spammed.
4. **WhatsApp, Phone, Email & Booking Links:** Validates `wa.me`, `api.whatsapp.com`, `tel:`, `mailto:`, and booking/checkout CTAs for missing or placeholder destinations.
5. **Key Navigation & Primary CTAs:** Checks up to 12 primary navigation and CTA links for broken destinations (404s, timeouts, errors).
6. **Shareable Client Sign-Off (`/r/:id`):** Plain-English checklist, side-by-side live Desktop & Mobile screenshots with lightbox zoom, Print/Save PDF styling, collapsible developer technical details, and a persisted client approval form.

## Security & Abuse Hygiene

- Strict SSRF protection blocks `localhost`, private RFC 1918 ranges, loopback, link-local / cloud metadata (`169.254.169.254`), IPv6 private/mapped ranges, and non-`http(s)` schemes (validated both before launch and after redirects).
- 35-second per-check timeout, concurrency limit, and IP rate limiting.
- Strict HTML escaping on all user and scraped values.
- Optional `MERRYSHIPMAS_TELEMETRY_HTML` environment variable for injecting analytics/telemetry into `<head>`.

## Run Locally

```bash
npm install
npm run build
npm test
npm start
```

Open `http://localhost:7860`.

If you already have Chrome/Chromium installed locally, you can skip Playwright's browser download with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install`; Signoff auto-detects `/usr/bin/google-chrome` or uses `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`.

## Docker

```bash
docker build -t signoff .
docker run -p 7860:7860 signoff
```

## Deploy on Vercel

1. Import `Xclusivkhodes/signoff` into Vercel (framework preset: **Other**). `vercel.json` routes every request to the Express app in `api/index.ts` with `maxDuration: 60`.
2. Create a **Vercel Blob** store and connect it to the project so `BLOB_READ_WRITE_TOKEN` is set. Reports, desktop/mobile screenshots and client sign-offs are then stored permanently, and `/r/:id` links keep working across cold starts.
   Without Blob, Vercel falls back to `/tmp`, which is wiped between instances; `GET /api/health` reports `storage` and `storageEphemeral` so this is visible immediately.
3. Optional: set `MERRYSHIPMAS_TELEMETRY_HTML` to inject extra markup into every page `<head>`. The Merry Shipmas user counter (`/u.js`, `data-project="signoff"`) is always included.

On Vercel, Chromium runs through `playwright-core` + `@sparticuz/chromium`. Locally and in Docker, Signoff uses the installed Playwright Chromium or system Chrome. The UI calls `POST /api/check`, which runs the whole desktop + mobile walkthrough inside one request and returns JSON (`{ id, reportUrl }`), so it does not depend on SSE streaming.
