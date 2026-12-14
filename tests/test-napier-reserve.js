/* NAPIER RESERVE HAND-OFF. Once live, #reservation-form must carry the chosen home as "Unit ID"
   (the Xano slug, napier-03) so heartland-reserve.js's from-form can resolve it; an empty home
   must never reach the hand-off. jsdom; fetch is stubbed and watched. */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");
const NAPIER = fs.readFileSync(path.join(__dirname, "..", "heartland-napier.js"), "utf8");
const RESERVE = fs.readFileSync(path.join(__dirname, "..", "heartland-reserve.js"), "utf8");
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ok  " + m); } else { fail++; console.log("  FAIL " + m); } }

function unit(n, st, extra) { return '<button class="nh_unit" data-nh-unit="' + n + '" data-status="' + st + '" data-nh-type="Studio" data-nh-x="1" data-nh-y="1" data-nh-w="1" data-nh-h="1"' + (extra || "") + '></button>'; }
function run(opts) {
  opts = opts || {};
  const pre = !!opts.pre;
  const attrs = 'data-nh-page data-nh-phase="' + (pre ? "prelaunch" : "live") + '"' + (pre && !opts.noDate ? ' data-nh-launch="2099-01-01T12:00:00+02:00"' : "") + ' data-nh-gate="off"';
  const units = opts.units || (unit(1, "reserved") + unit(2, "available") + unit(3, "available"));
  const html = "<!doctype html><html><head></head><body><div " + attrs + "></div>" +
    '<div data-nh-countdown><div class="nh_countdown_grid"></div></div><span data-nh-launch-label="short">[DATE] · 12:00</span>' +
    '<div data-nh-facade>' + units + '</div><div data-nh-home><div data-nh-home-body></div><a data-nh-home-cta href="#register">Reserve</a></div>' +
    '<div id="availability"></div><div data-hl-entry="napier"></div>' +
    '<form id="reservation-form"><input id="nh-email" name="Email" value="x@example.com"><input type="hidden" id="nh-unit-id" name="Waitlist-Homes" value=""><input type="submit" value="Join the Waitlist"></form>' +
    "</body></html>";
  const dom = new JSDOM(html, { url: "https://www.heartland.co.za/napier-dev", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  const posts = [];
  w.fetch = (u, o) => { posts.push({ u: String(u), body: o && o.body ? JSON.parse(o.body) : null }); return new Promise(() => {}); };
  w.matchMedia = w.matchMedia || function () { return { matches: false, addListener() {}, addEventListener() {} }; };
  w.HTMLElement.prototype.scrollIntoView = function () {};
  try { w.eval(NAPIER); } catch (e) { console.log("  napier eval error: " + e.message); }
  if (opts.reserve) { try { w.eval(RESERVE); } catch (e) { console.log("  reserve eval error: " + e.message); } }
  const d = w.document, f = d.getElementById("reservation-form");
  const hid = () => f.querySelector('input[name="Unit ID"]');
  const submit = () => { const ev = new w.Event("submit", { bubbles: true, cancelable: true }); f.dispatchEvent(ev); return ev; };
  return { w, d, f, hid, submit, posts };
}

(async function () {
const ready = async (r) => { for (let i = 0; i < 100 && typeof r.w.HLEntry === "undefined"; i++) { await new Promise((z) => setTimeout(z, 5)); } };
console.log("live: first available home is in the form");
let r = run();
ok(!!r.hid(), "hidden field renamed to Unit ID");
ok(!r.f.querySelector('input[name="Waitlist-Homes"]'), "no empty Waitlist-Homes field left");
ok(r.hid() && r.hid().value === "napier-02", "Unit ID = napier-02 (Home 1 is reserved)");
ok(r.f.querySelector("input[type=submit]").value === "Reserve Home 2", "button names the home");

console.log("live: picking a home updates the form");
r.d.querySelector('[data-nh-unit="3"]').dispatchEvent(new r.w.MouseEvent("click", { bubbles: true, cancelable: true }));
ok(r.hid().value === "napier-03", "Unit ID follows the pick");
r.d.querySelector('[data-nh-unit="1"]').dispatchEvent(new r.w.MouseEvent("click", { bubbles: true, cancelable: true }));
ok(r.hid().value === "napier-03", "a reserved home cannot be picked");

console.log("live: two-digit homes and data-nh-ref override");
r = run({ units: unit(12, "available") });
ok(r.hid().value === "napier-12", "Home 12 -> napier-12");
r = run({ units: unit(4, "available", ' data-nh-ref="napier:4"') });
ok(r.hid().value === "napier:4", "data-nh-ref wins");

console.log("live: the reserve hand-off receives the home");
r = run({ reserve: true });
await ready(r);
ok(typeof r.w.HLEntry !== "undefined", "hand-off armed");
let ev = r.submit();
ok(ev.defaultPrevented, "submit taken over by the hand-off");
const ff = r.posts.filter((p) => /from-form/.test(p.u));
ok(ff.length === 1, "one from-form POST");
ok(ff.length === 1 && ff[0].body.property_slug === "napier", "property_slug napier");
ok(ff.length === 1 && ff[0].body.pairs.some((p) => p.k === "Unit ID" && p.v === "napier-02"), "pairs carry Unit ID = napier-02");

console.log("live: no available home, nothing reaches the hand-off");
r = run({ reserve: true, units: unit(1, "reserved") + unit(2, "sold") });
await ready(r);
ev = r.submit();
ok(ev.defaultPrevented, "submit blocked");
ok(r.posts.filter((p) => /from-form/.test(p.u)).length === 0, "no from-form POST with an empty home");

console.log("pre-launch: the waitlist form is untouched");
r = run({ pre: true });
ok(!r.hid() && !!r.f.querySelector('input[name="Waitlist Homes"]'), "still the waitlist field");

console.log("pre-launch with no launch date: waitlist, no countdown, no [DATE]");
r = run({ pre: true, noDate: true });
ok(!r.hid() && !!r.f.querySelector('input[name="Waitlist Homes"]'), "form is the waitlist");
ok(!r.d.querySelector("[data-hl-entry]") , "reserve hand-off parked");
ok(r.d.querySelector(".nh_countdown_grid").style.display === "none", "countdown hidden");
ok(r.d.querySelector('[data-nh-launch-label="short"]').textContent === "Soon", "short label reads Soon");
ok(!r.d.documentElement.classList.contains("nh-launched"), "not marked launched");

console.log("\n" + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
})();
