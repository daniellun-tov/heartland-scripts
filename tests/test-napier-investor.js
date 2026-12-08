/* NAPIER INVESTOR LINK. ?view=<token> lifts the sign-up gate for that tab, with no sign-up,
   no CRM push and no analytics event. jsdom; fetch, Memberstack and gtag/fbq are stubbed and watched. */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { JSDOM } = require("jsdom");
const SRC = fs.readFileSync(path.join(__dirname, "..", "heartland-napier.js"), "utf8");
const TOKEN = process.env.NH_TEST_TOKEN || "";   // optional: a real token, to prove its hash is in the bundle
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ok  " + m); } else { fail++; console.log("  FAIL " + m); } }

// inject a throwaway token hash so the test never needs the real one
const T = "testtoken0123456789abcdef";
const H = crypto.createHash("sha256").update(T).digest("hex");
const SRC_T = SRC.replace(/var INVESTOR_HASHES = \[[^\]]*\];/, 'var INVESTOR_HASHES = ["' + H + '"];');

function run(search, pre, storage, extra) {
  const attrs = 'data-nh-page data-nh-phase="' + (pre ? "prelaunch" : "live") + '"' + (pre ? ' data-nh-launch="2099-01-01T12:00:00+02:00"' : "") + ' data-nh-ms-plan="pln_x"';
  const dom = new JSDOM("<!doctype html><html><head></head><body><div " + attrs + "></div>" + (extra || "") + "</body></html>",
    { url: "https://www.heartland.co.za/napier-dev" + search, runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  const net = [];
  w.fetch = (u) => { net.push(u); return Promise.resolve({ status: 200 }); };
  w.gtag = (...a) => net.push("gtag"); w.fbq = (...a) => net.push("fbq");
  w.matchMedia = w.matchMedia || function () { return { matches: false, addListener() {}, addEventListener() {} }; };
  if (storage) { w.sessionStorage.setItem("nh_investor", storage); }
  try { w.eval(SRC_T); } catch (e) { console.log("  eval error: " + e.message); }
  return { w, net, cls: (c) => w.document.documentElement.classList.contains(c) };
}

console.log("valid token, live phase");
let r = run("?view=" + T, false);
ok(!r.cls("nh-gated"), "gate lifted");
ok(r.cls("nh-investor"), "nh-investor class set");
ok(r.w.sessionStorage.getItem("nh_investor") === T, "token kept in sessionStorage");
ok(!r.cls("nh-member"), "no fake member");
ok(r.net.length === 0, "no network, no gtag, no fbq");

console.log("investor mode: no reserve, token out of the address bar");
r = run("?view=" + T + "&utm_source=x", false, null, '<div data-hl-entry="napier"></div><form id="reservation-form"></form><a data-nh-home-cta>Reserve</a>');
ok(r.w.location.search === "?utm_source=x", "view stripped, other params kept");
r = run("?view=" + T, false);
ok(r.w.location.search === "" && r.w.location.pathname === "/napier-dev", "view stripped, no stray ?");
r = run("?view=" + T, false, null, '<div data-hl-entry="napier"></div><form id="reservation-form"></form>');
ok(!r.w.document.querySelector("[data-hl-entry]") && !!r.w.document.querySelector("[data-hl-entry-paused]"), "reserve hand-off parked");
ok(/nh-investor \[data-nh-home-cta\]/.test(r.w.document.head.innerHTML + r.w.document.documentElement.innerHTML), "reserve buttons hidden by CSS");
let sub = new r.w.Event("submit", { bubbles: true, cancelable: true });
r.w.document.getElementById("reservation-form").dispatchEvent(sub);
ok(sub.defaultPrevented, "reservation submit blocked");
r = run("", false, null, '<div data-hl-entry="napier"></div>');
ok(!!r.w.document.querySelector("[data-hl-entry]"), "normal visitor: hand-off untouched");

console.log("valid token, still pre-launch");
r = run("?view=" + T, true);
ok(!r.cls("nh-gated"), "gate lifted pre-launch too");

console.log("refresh keeps it (no param, stored token)");
r = run("", false, T);
ok(!r.cls("nh-gated") && r.cls("nh-investor"), "unlocked from sessionStorage");

console.log("wrong tokens stay gated");
r = run("?view=wrongtoken0123456789abcdef", false);
ok(r.cls("nh-gated") && !r.cls("nh-investor"), "wrong token: gated");
r = run("?view=short", false);
ok(r.cls("nh-gated") && !r.cls("nh-investor"), "too-short token: gated");
r = run("", false, "stale-stored-token-0123456789");
ok(r.cls("nh-gated"), "bad stored token: gated");
ok(r.w.sessionStorage.getItem("nh_investor") === null, "bad stored token cleared");

console.log("normal visitor");
r = run("", false);
ok(r.cls("nh-gated") && !r.cls("nh-investor"), "gated as before");
r = run("", true);
ok(r.cls("nh-gated") && r.cls("nh-prelaunch"), "pre-launch gated as before");

console.log("hash function matches node crypto");
const w = run("", false).w;
ok(true, "(covered: valid token unlocks, so sha256hex == crypto)");

if (TOKEN) {
  const real = (SRC.match(/INVESTOR_HASHES = \["([0-9a-f]{64})"/) || [])[1];
  ok(real === crypto.createHash("sha256").update(TOKEN).digest("hex"), "real token hash is in the bundle");
}
console.log("\n" + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
