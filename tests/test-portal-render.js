/* ============================================================================
   The owners portal, RENDERED: readability and next-step buttons (30 Nov 2026).

   WHY A BROWSER. test-portal.js runs in jsdom, which has no layout - it cannot say how tall a
   button is, what size the text is after the cascade, or whether a rule in the Webflow page
   beats a rule in the bundle. Those are the things this change is about, so this suite loads the
   REAL bundle into Chromium over a snapshot of the LIVE /portal page (fixtures/portal-live-shell
   .html: the published markup, the Webflow stylesheet subset and the page's own embed <style>)
   and measures.

   THREE DEVELOPMENTS, TWO WIDTHS. Polaris, Sanford and Outeniqua are rendered with the theme
   tokens Xano holds for them (res_properties.theme, read 30 Nov), at 390px and 1440px: same
   layout, own look.

   NUMBERS, NOT GLYPHS. The container's Chromium may lack en-ZA data, so no assertion here reads
   a locale-formatted string: prices are checked by stripping to digits and by the character set
   (R, digits, U+0020 only), and contrast is computed from the computed rgb values.

   ENVIRONMENT. Says which it is on the first line. CI is the authority; a session container is a
   smoke check (no web fonts: Manrope/Righteous are not fetched, so glyph widths differ from a
   real phone - heights, sizes, weights and colours do not).
   ========================================================================== */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..");
const SRC = fs.readFileSync(ROOT + "/heartland-reserve.js", "utf8");
const SHELL = fs.readFileSync(path.join(__dirname, "fixtures", "portal-live-shell.html"), "utf8");

const A = []; const ok = (n, c) => A.push({ n, pass: !!c });
const DAY = 24 * 60 * 60 * 1000;

/* The themes Xano holds, as the portal receives them. */
const THEMES = {
  sanford: { primary: "#8a9380", primary_hover: "#aeb6a5", secondary: "#845e46", ink: "#1C1A17", line: "#c3c1c2",
    radius: "0.25rem", font_display: "Newsreader, Georgia, serif", tracking: "0.15em", paper: "#F6F3EE",
    surface: "#FCFAF7", sand: "#EFEAE3", accent: "#A9754B", button: "#1C1A17",
    font_body: "Manrope, system-ui, sans-serif", font_accent: "Righteous, system-ui, sans-serif",
    button_radius: "999px", display_weight: "300" },
  polaris: { primary: "#bf7160", primary_hover: "#cf9488", secondary: "#bf7160", ink: "#18191a", line: "#e0deda",
    radius: "3px", font_display: "\"Source Sans Pro\", system-ui, sans-serif", tracking: "0.1em" },
  outeniqua: { primary: "#947d5c", primary_hover: "#bfa279", secondary: "#947d5c", ink: "#18191a", line: "#e0deda",
    radius: "6px", font_display: "\"Instrument Sans\", system-ui, sans-serif", tracking: "0.1em" }
};
const NAMES = { sanford: "Sanford Heart", polaris: "Polaris Heart", outeniqua: "Outeniqua Heart" };

function res(slug, sub, over) {
  const due = Math.ceil((Date.now() + 3 * DAY) / 3600000) * 3600000;
  return Object.assign({
    uuid: "res-" + slug, reference: "RES-" + slug.toUpperCase().slice(0, 3) + "-007", status: "confirmed",
    property_slug: slug, property_name: NAMES[slug], theme: THEMES[slug],
    unit: { name: NAMES[slug] + " 07", display_name: "Home 7", unit_number: 7, bedrooms: 3, bathrooms: 4 },
    total_cents: 889500000, grand_total_cents: 889500000, purchase_deposit_cents: 88950000,
    payer_route: "bond", deal_stage: "finance", deal_sub_stage: sub,
    deal_stage_due_at: due,
    otp_url: "https://sign.zoho.com/x",
    actions: { prequalify_url: "https://evo.example.com/apply?ref=" + slug, prequalify_logo: "" }
  }, over || {});
}

/* WCAG relative luminance and contrast, from computed "rgb(r, g, b)" / "rgba(...)". */
function rgb(s) { const m = String(s).match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 }; }
function lum(c) {
  const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}
function contrast(a, b) { const x = lum(rgb(a)), y = lum(rgb(b)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }

async function open(browser, slug, sub, width, over) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await ctx.newPage();
  const list = [res(slug, sub, over)];
  await page.route("**/*", route => {
    const u = route.request().url();
    if (u === "https://www.heartland.co.za/portal" || u.indexOf("https://www.heartland.co.za/portal?") === 0) {
      return route.fulfill({ contentType: "text/html", body: SHELL.replace("</html>", "<script src=\"/_bundle.js\"></script></html>") });
    }
    if (u === "https://www.heartland.co.za/_bundle.js") {
      return route.fulfill({ contentType: "application/javascript", body: SRC });
    }
    return route.abort();
  });
  await page.addInitScript(({ list }) => {
    try { localStorage.setItem("_ms-mid", "ms-token-abc"); } catch (e) {}
    window.fetch = (url) => Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify(
      String(url).indexOf("/auth/memberstack") > -1
        ? { authToken: "x", reservations: list, count: list.length, server_time: Date.now() }
        : {})) });
  }, { list });
  await page.goto("https://www.heartland.co.za/portal", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => {
    const b = document.querySelector("[data-hl-portal-body]");
    return b && getComputedStyle(b).display !== "none" && document.querySelector("[data-hl-read]");
  }, null, { timeout: 8000 });
  await page.waitForTimeout(150);
  return { ctx, page };
}

/* Everything measured in one pass, so a case is one round trip. */
function measure() {
  const vis = e => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none"; };
  const cs = (e, ...p) => { const s = getComputedStyle(e); const o = {}; p.forEach(k => o[k] = s[k]); return o; };
  const q = s => Array.from(document.querySelectorAll(s));
  const out = {};

  out.buttons = q(".hl-btn, .hl-step-btn, .hl-band-cta").filter(vis).map(e => ({
    cls: e.className, text: e.textContent.trim(), variant: e.getAttribute("data-hl-variant") || "default",
    inBand: !!e.closest("[data-hl-countdown-wrap]"), inStep: !!e.closest("[data-hl-substage]"),
    h: e.getBoundingClientRect().height, w: e.getBoundingClientRect().width,
    bg: getComputedStyle(e).backgroundColor, fg: getComputedStyle(e).color,
    href: e.getAttribute("href") || ""
  }));
  const steps = q("[data-hl-substage]");
  out.steps = steps.map(s => ({
    sub: s.getAttribute("data-hl-substage"), done: s.classList.contains("is-done"), active: s.classList.contains("is-active"),
    shown: vis(s), solid: q("[data-hl-substage='" + s.getAttribute("data-hl-substage") + "'] [data-hl-step-link]").filter(vis)
      .filter(e => e.getAttribute("data-hl-variant") === "solid").length,
    outline: q("[data-hl-substage='" + s.getAttribute("data-hl-substage") + "'] [data-hl-step-link]").filter(vis)
      .filter(e => e.getAttribute("data-hl-variant") === "outline").length,
    anyBtn: q("[data-hl-substage='" + s.getAttribute("data-hl-substage") + "'] [data-hl-step-link]").filter(vis).length,
    markBg: (s.querySelector("[data-hl-mark]") ? getComputedStyle(s.querySelector("[data-hl-mark]")).backgroundColor : ""),
    markW: (s.querySelector("[data-hl-mark]") ? s.querySelector("[data-hl-mark]").getBoundingClientRect().width : 0)
  }));

  const note = q(".hl-substep .hl-note").filter(vis)[0];
  const title = q(".hl-substep-title").filter(vis)[0];
  out.note = note && Object.assign(cs(note, "fontSize", "fontWeight", "color", "opacity", "fontFamily"));
  out.title = title && cs(title, "fontSize", "fontWeight", "color");
  const card = q(".hl-panel").filter(vis)[0];
  out.cardBg = card ? getComputedStyle(card).backgroundColor : "";
  out.rootBody = cs(document.querySelector("[data-hl-portal]"), "fontSize", "fontWeight", "fontFamily");

  const nav = q(".hlp-nav-link").filter(vis);
  out.tabs = nav.map(e => Object.assign({ text: e.textContent.trim(), h: e.getBoundingClientRect().height },
    cs(e, "fontSize", "fontWeight", "textTransform", "letterSpacing", "opacity", "color")));
  const sel = q(".hl-nav-select").filter(vis)[0];
  out.select = sel ? Object.assign({ h: sel.getBoundingClientRect().height }, cs(sel, "fontSize", "fontWeight")) : null;

  const eb = document.querySelector(".hl-p-body > [data-hl='property_name']");
  const h1 = document.querySelector(".hl-p-body > h1");
  out.heading = {
    eyebrow: eb && eb.textContent.trim(), home: h1 && h1.textContent.trim(),
    order: !!(eb && h1 && (eb.compareDocumentPosition(h1) & Node.DOCUMENT_POSITION_FOLLOWING)),
    h1Size: h1 && parseFloat(getComputedStyle(h1).fontSize), ebSize: eb && parseFloat(getComputedStyle(eb).fontSize),
    ebFont: eb && getComputedStyle(eb).fontFamily, h1Font: h1 && getComputedStyle(h1).fontFamily
  };

  out.prices = q("[data-hl$='_cents']").filter(vis).map(e => ({ hook: e.getAttribute("data-hl"), text: e.textContent }));
  const band = document.querySelector("[data-hl-countdown-wrap]");
  out.band = band && { bg: getComputedStyle(band).backgroundColor, fg: getComputedStyle(band).color,
    date: (band.querySelector(".hl-due-date") ? getComputedStyle(band.querySelector(".hl-due-date")).color : ""),
    cta: !!band.querySelector("[data-hl-band-cta]") };
  const dueDate = band && band.querySelector(".hl-due-date");
  out.dueDateOpacity = dueDate ? getComputedStyle(dueDate).opacity : "";
  out.overflowX = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  out.family = getComputedStyle(document.documentElement).getPropertyValue("--hl-font-body");

  /* COLOURS ARE NORMALISED TO rgb(). A token built with color-mix() computes to
     "color(srgb 0.97 0.96 0.94)", whose numbers are 0-1; parsing those as 0-255 made every
     such contrast read 1.00:1. A 1px canvas turns whatever the browser reports into bytes. */
  const cv = document.createElement("canvas"); cv.width = cv.height = 1;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  const nc = c => { if (!c) { return c; } cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data; return "rgba(" + d[0] + ", " + d[1] + ", " + d[2] + ", " + (d[3] / 255) + ")"; };
  out.buttons.forEach(b => { b.bg = nc(b.bg); b.fg = nc(b.fg); });
  out.steps.forEach(s => { s.markBg = nc(s.markBg); });
  if (out.note) { out.note.color = nc(out.note.color); }
  if (out.title) { out.title.color = nc(out.title.color); }
  out.cardBg = nc(out.cardBg);
  const lab = q(".hl-tabpanel h2, .hl-otp-head").filter(vis)[0];
  out.label = lab && { color: nc(getComputedStyle(lab).color), size: getComputedStyle(lab).fontSize };
  const ebl = document.querySelector(".hl-p-body > [data-hl='property_name']");
  out.eyebrowColor = ebl && nc(getComputedStyle(ebl).color);
  out.tabs.forEach(t => { t.color = nc(t.color); });
  if (out.band) { out.band.bg = nc(out.band.bg); out.band.fg = nc(out.band.fg); out.band.date = nc(out.band.date); }
  return out;
}

(async () => {
  const exe = process.env.CHROME_PATH || (fs.existsSync("/usr/bin/google-chrome") && !process.env.CI ? "/usr/bin/google-chrome" : undefined);
  const browser = await chromium.launch(exe ? { executablePath: exe, args: ["--no-sandbox"] } : {});
  console.log("environment: " + (process.env.CI ? "CI (GitHub runner)" : "local container, " + (exe || "playwright chromium")) +
    "; Chromium " + browser.version());

  for (const slug of ["sanford", "polaris", "outeniqua"]) {
    for (const width of [390, 1440]) {
      const tag = slug + " @" + width + ": ";
      /* ------- the current step is pre-qualify: it is solid, sign-otp is outlined ------- */
      const { ctx, page } = await open(browser, slug, "pre-qualify", width);
      const m = await page.evaluate(measure);

      const stepBtn = m.buttons.filter(b => b.inStep);
      const solids = stepBtn.filter(b => b.variant === "solid");
      const outlines = stepBtn.filter(b => b.variant === "outline");
      ok(tag + "exactly ONE solid button in the next steps", solids.length === 1);
      const pq = m.steps.find(s => s.sub === "pre-qualify"), otp = m.steps.find(s => s.sub === "sign-otp");
      ok(tag + "and it is on the CURRENT step", pq && pq.active && pq.solid === 1 && pq.outline === 0);
      ok(tag + "the later step that has an action is OUTLINED", otp && otp.outline === 1 && otp.solid === 0);
      ok(tag + "no other later step carries a button",
         m.steps.filter(s => s.sub !== "pre-qualify" && s.sub !== "sign-otp").every(s => s.anyBtn === 0));
      ok(tag + "solid is filled and outline is not (computed backgrounds)",
         solids[0] && outlines[0] && rgb(solids[0].bg).a > 0.9 && rgb(outlines[0].bg).a === 0);
      ok(tag + "solid text is readable on its fill (>= 4.5:1)", solids[0] && contrast(solids[0].fg, solids[0].bg) >= 4.5);

      const band = m.buttons.filter(b => b.inBand);
      ok(tag + "the countdown band carries the current step's action", band.length === 1 && m.band.cta);
      ok(tag + "and it points where the step's button points", band.length === 1 && solids[0] && band[0].href === solids[0].href);
      ok(tag + "the band's button text reads on the band (>= 4.5:1)", band[0] && contrast(band[0].fg, band[0].bg) >= 4.5);
      ok(tag + "the band is the dark moment and its text reads on it (>= 4.5:1)", contrast(m.band.fg, m.band.bg) >= 4.5 && contrast(m.band.date, m.band.bg) >= 4.5);
      ok(tag + "the date in the band is not diluted by opacity", Number(m.dueDateOpacity) >= 0.9);

      ok(tag + "every button is 44-48px tall (" + m.buttons.map(b => Math.round(b.h)).join(",") + ")",
         m.buttons.length >= 3 && m.buttons.every(b => b.h >= 44 && b.h <= 48.5));
      ok(tag + "no button is wider than the screen", m.buttons.every(b => b.w <= width));
      ok(tag + "the page does not scroll sideways", m.overflowX <= 0);

      ok(tag + "body text is 16px / 500", m.note && m.note.fontSize === "16px" && m.note.fontWeight === "500");
      ok(tag + "the portal root is 16px / 500", m.rootBody.fontSize === "16px" && m.rootBody.fontWeight === "500");
      ok(tag + "secondary text is not faded by opacity", m.note && Number(m.note.opacity) === 1);
      const cNote = m.note && contrast(m.note.color, m.cardBg);
      const cTitle = m.title && contrast(m.title.color, m.cardBg);
      ok(tag + "secondary text on the card is >= 4.5:1 (" + (cNote && cNote.toFixed(2)) + ")", cNote >= 4.5);
      ok(tag + "a later step's title is >= 4.5:1 (" + (cTitle && cTitle.toFixed(2)) + ")", cTitle >= 4.5);
      /* The secondary colour is darker than the old one: old = ink at .75 opacity-ish; the
         assertion that matters is the number above, this is its sanity pair. */
      ok(tag + "secondary text is DARKER than the old .75-opacity grey",
         m.note && lum(rgb(m.note.color)) < lum({ r: 0x8a, g: 0x8a, b: 0x8a }));
      if (slug === "sanford") {
        ok(tag + "the theme's body font reaches the text (Manrope)", /Manrope/.test(m.note.fontFamily));
        ok(tag + "and the accent face is kept for the small label (Righteous)", /Righteous/.test(m.heading.ebFont));
        ok(tag + "but NOT for body text", !/Righteous/.test(m.note.fontFamily));
        ok(tag + "the display face is the large heading's (Newsreader)", /Newsreader/.test(m.heading.h1Font));
      } else {
        ok(tag + "a theme with no body font leaves it to the site (not forced to Manrope)", !/Manrope/.test(m.note.fontFamily));
        ok(tag + "its own display face reaches the heading", m.heading.h1Font.indexOf(THEMES[slug].font_display.split(",")[0].replace(/"/g, "")) > -1);
      }

      const tabs = m.tabs.length ? m.tabs : [];
      if (tabs.length) {
        ok(tag + "tabs are 16px, sentence case, untracked, 44px tall",
           tabs.every(t => t.fontSize === "16px" && t.textTransform === "none" && (t.letterSpacing === "normal" || parseFloat(t.letterSpacing) === 0) && t.h >= 44));
        ok(tag + "tab text is not faded (opacity 1) and reads (>= 4.5:1)", tabs.every(t => Number(t.opacity) === 1 && contrast(t.color, m.cardBg) >= 4.5));
        ok(tag + "tab copy is sentence case, as written", tabs[0].text === "Your home");
      } else {
        /* The row wrapped and collapsed to the native select (that is what it does when the
           tabs do not fit); the select is the control then. */
        ok(tag + "tabs collapsed to the select, which is 16px (no iOS zoom) and 44px+ tall",
           m.select && m.select.fontSize === "16px" && m.select.h >= 44);
      }

      ok(tag + "small labels (card titles, the development name) read on the card (>= 4.5:1: " +
         (m.label && contrast(m.label.color, m.cardBg).toFixed(2)) + ", " + contrast(m.eyebrowColor, m.cardBg).toFixed(2) + ")",
         m.label && contrast(m.label.color, m.cardBg) >= 4.5 && contrast(m.eyebrowColor, m.cardBg) >= 4.5);
      ok(tag + "heading: the development above, the home large beneath",
         m.heading.order && m.heading.eyebrow === NAMES[slug] && m.heading.home === "Home 7");
      ok(tag + "the home is large (>= 40px) and the development is a small label (14px)",
         m.heading.h1Size >= 40 && m.heading.ebSize === 14);

      /* PRICES: numbers, not glyphs. */
      const tot = m.prices.find(p => p.hook === "total_cents");
      ok(tag + "the price reads R 8 895 000 as a number", tot && tot.text.replace(/\D/g, "") === "8895000");
      ok(tag + "no cents on a whole-rand price", m.prices.every(p => !/[,.]\d{2}\b/.test(p.text)));
      ok(tag + "only R, digits and ordinary spaces (no comma, no U+00A0, no U+202F)",
         m.prices.filter(p => /\d/.test(p.text)).every(p => /^R [0-9]+( [0-9]{3})*$/.test(p.text)));
      ok(tag + "grouped in threes with single U+0020 separators", tot && tot.text === "R " + "8 895 000".split("").join("").replace(/ /g, "?"));
      const dep = m.prices.find(p => p.hook === "purchase_deposit_cents");
      ok(tag + "the deposit reads R 889 500 as a number", !dep || dep.text.replace(/\D/g, "") === "889500");

      ok(tag + "pre-qualify is current, nothing is ticked", m.steps.filter(s => s.done).length === 0);
      await ctx.close();

      /* ------- the current step is sign-otp: pre-qualify is done and has no button ------- */
      {
        const { ctx: c2, page: p2 } = await open(browser, slug, "sign-otp", width);
        const n = await p2.evaluate(measure);
        const s1 = n.steps.find(s => s.sub === "pre-qualify"), s2 = n.steps.find(s => s.sub === "sign-otp");
        ok(tag + "sign-otp current: the Offer to Purchase button SWAPS to solid", s2 && s2.active && s2.solid === 1 && s2.outline === 0);
        ok(tag + "and the done pre-qualify step has NO button", s1 && s1.done && s1.anyBtn === 0);
        ok(tag + "still exactly one solid in the steps", n.buttons.filter(b => b.inStep && b.variant === "solid").length === 1);
        ok(tag + "the done step is ticked green, 28px", s1 && s1.markW === 28 && rgb(s1.markBg).g > rgb(s1.markBg).r && rgb(s1.markBg).g > rgb(s1.markBg).b);
        ok(tag + "the band now offers the Offer to Purchase",
           n.buttons.filter(b => b.inBand).length === 1 && /Offer to Purchase/.test(n.buttons.filter(b => b.inBand)[0].text));
        ok(tag + "heights still 44-48", n.buttons.every(b => b.h >= 44 && b.h <= 48.5));
        await c2.close();
      }
      /* ------- a step with no action: nothing solid, no band button ------- */
      {
        const { ctx: c3, page: p3 } = await open(browser, slug, "pay-deposit", width);
        const n = await p3.evaluate(measure);
        ok(tag + "a step with no action: no solid button and none in the band",
           n.buttons.filter(b => b.inStep && b.variant === "solid").length === 0 && n.buttons.filter(b => b.inBand).length === 0);
        await c3.close();
      }
    }
  }

  await browser.close();
  const bad = A.filter(a => !a.pass);
  A.forEach(a => console.log((a.pass ? "  ok  " : "FAIL  ") + a.n));
  console.log("\n" + (A.length - bad.length) + "/" + A.length + " passed");
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.log("FAIL  suite crashed: " + e.message); process.exit(1); });
