/* ============================================================================
   HEARTLAND — SANFORD HEART v2 brochure page  (/sanford-dev-2)

   One file, one tag. Runs only where the page carries [data-sd2-page].
   Every module below is independent: it looks for its own root element and
   does nothing when that element is absent, so partial pages and Designer
   previews never throw.

   WHAT LIVES HERE (and what does not)
     - Scroll reveals, parallax, nav state, sticky reserve bar
     - Hero + flythrough video loaders (poster owns LCP; video attaches on load)
     - "Life here" sticky scroller (600vh, scroll-progress driven)
     - Flythrough video card (plays muted on scroll-in; steps are static copy)
     - Day / sunset / night lighting toggle (ported from web/lighting-toggle.html)
     - Availability selector: pins, footprints, strip, detail card, filters,
       counts in the hero + stats + legend, hand-off into #reservation-form
     - Unit-type cards: counts and from-prices derived from the Units list
     - "Make it yours": accordion panels, option picks, previews, summary chips
     - Explore-more reveal, VR tabs, bond calculator drawer, map/aerial toggles

   WHAT IT NEVER DOES
     - It never contains a fact about the CMS. Every unit, type, floor and add-on
       is read from the Webflow Collection Lists on the page (data-* attributes
       and bound text). Add an eighth home in the CMS and nothing here changes.
     - It never owns the reservation. The form is #reservation-form and the
       hand-off is heartland-reserve.js (data-hl-entry="sanford"); this file only
       fills the hidden "Unit ID" field and the visible summary.

   CLASS CONTRACT (all Webflow-native combos toggled here)
     .sd2_reveal            + .is-inview
     .sd2_nav               + .is-scrolled .is-open
     .sd2_nav_links / .sd2_nav_cta / .sd2_nav_burger / .sd2_nav_burger_line   + .is-open
     .sd2_hero_video, .sd2_fly_video        + .is-playing
     .sd2_life_slide .is-active  .sd2_life_cap .is-on  .sd2_life_dot .is-current
     .sd2_light .is-auto   .sd2_light_img .is-on   .sd2_light_tab .is-active
     .sd2_pin  .is-active .is-hover .is-dim .is-reserved .is-sold
     .sd2_map_overlay .is-on
     .sd2_strip_btn .is-active .is-dim .is-reserved .is-sold
     .sd2_detail .is-active      .sd2_filter .is-active
     .sd2_up_panel/.sd2_up_tab/.sd2_up_title/.sd2_up_pick/.sd2_up_body .is-open
     .sd2_option .is-active .is-dim
     .sd2_explore .is-open  .sd2_calc .is-open  .sd2_calc_backdrop .is-open
     .sd2_aerial_map .is-open   .sd2_bar .is-visible

   ?sd2_debug=1 logs.
   ========================================================================== */
(function (w, d) {
  "use strict";

  var PAGE = d.querySelector("[data-sd2-page]");
  if (!PAGE) { return; }

  var DEBUG = /[?&]sd2_debug=1/.test(w.location.search);
  function log() { if (DEBUG && w.console) { console.log.apply(console, ["[sd2]"].concat([].slice.call(arguments))); } }

  var EASE_OUT = "cubic-bezier(.2,.7,.2,1)";
  var reduceMotion = w.matchMedia && w.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var qs = function (sel, root) { return (root || d).querySelector(sel); };
  var qsa = function (sel, root) { return [].slice.call((root || d).querySelectorAll(sel)); };
  var on = function (el, ev, fn, opts) { if (el) { el.addEventListener(ev, fn, opts || false); } };
  var isHidden = function (el) { return !el || el.classList.contains("w-condition-invisible"); };
  var text = function (el) { return el ? String(el.textContent || "").trim() : ""; };
  // a11y (14 Oct): a video whose frame the visitor paused ([data-sd2-paused] on its pause scope)
  // must not be restarted by any autoplay path (WCAG 2.2.2). See pauses() at the end.
  var userPaused = function (v) { return !!(v && v.closest && v.closest("[data-sd2-paused]")); };
  var num = function (v) { var n = parseFloat(String(v === null || v === undefined ? "" : v).replace(/[^0-9.\-]/g, "")); return isNaN(n) ? 0 : n; };

  /* Prices in the CMS are stored both as text ("R3,595,000") and as a number.
     Format the number ourselves so every place on the page agrees. */
  function money(n) { return "R " + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " "); } // ordinary spaces - heartland-rand-format
  function short(n) { return "R " + (n / 1000000).toFixed(2).replace(/0$/, "").replace(/\.0$/, "").replace(".", ",") + "m"; } // heartland-rand-format: R 7,9m

  /* PRICES FROM XANO (switch, 24 Nov 2026). Today every per-home figure rides in the page HTML
     (CMS bindings: data-price, data-price-text, data-levy, data-rates on the map items and the
     price text in the detail cards and strip), so "gated" only ever meant hidden by CSS.
     With data-sd2-prices="xano" on .sd2_page (or ?sd2_prices=xano to test) the bundle stops
     reading any of that and the figures come from Xano instead:
       - the DEVELOPMENT and per-TYPE "from" prices are public: GET public/inventory?property=sanford
       - the PER-HOME figures (price, levy, rates) are members-only: once module 15 says the visitor
         is on the Sanford plan (html.sd2-member), the Memberstack token is exchanged at
         POST auth/memberstack and GET member/prices?property=sanford is merged into UNITS.
     Until then (and for anyone who is not a member) UNITS carry price 0 / levy 0 / rates 0 and
     nothing per-home is written to the DOM, text or attribute: gateScrub() also blanks the
     Designer's placeholder text in every gated slot. The Xano token lives in memory only.
     Switch off (the default) and none of this runs: the page behaves exactly as before. */
  var XP = /^xano$/i.test(PAGE.getAttribute("data-sd2-prices") || "") || /[?&]sd2_prices=xano\b/.test(w.location.search);
  var XANO = "https://x7aj-untn-pq4t.n7e.xano.io/api:i0YhKPAV";
  var XP_PROPERTY = "sanford";
  var FROM = { dev: 0, byLetter: {}, known: false };   // public from-prices (rand), only when the basis is "available"; known once Xano has answered
  var MP = { ok: false, tok: "", busy: false };   // member prices state; tok = Xano token, memory only
  var BOOTED = false;
  var RAND_RE = /R\s*\d/;
  /* Rand text when there is a figure; in XP mode an empty slot (never "R 0" / "NaN") when there is not. */
  function mny(n, empty) { return XP && !(n > 0) ? (empty || "") : money(n); }
  /* "R 4 515,96": rand with cents, comma decimal (heartland-rand-format). Levies and rates. */
  function mnyc(n) {
    if (XP && !(n > 0)) { return ""; }
    var p = Number(n).toFixed(2).split(".");
    return "R " + p[0].replace(/\B(?=(\d{3})+(?!\d))/g, " ") + "," + p[1];
  }

  /* PHASE. The page says which phase it is in, on .sd2_page:
       data-sd2-phase="prelaunch"   waitlist + countdown until data-sd2-launch, then it flips to
                                    live BY ITSELF at that moment - no publish needed
       data-sd2-phase="live"        live now, whatever the date
       data-sd2-launch="2026-10-02T12:00:00+02:00"   the launch moment (the countdown and the flip)
       data-sd2-gate="off"          optional: open availability and prices to everyone once live
                                    (default: members only, before AND after launch)
       data-sd2-ms-plan="pln_..."   the Memberstack plan a sign-up joins
     Live is the page as it was before the waitlist: per-home prices, "Reserve home N", the
     section 09 reservation hand-off to /reserve-flow. The gate stays: until you sign up or sign
     in, the availability selector is blurred and every price is a "Sign up to see pricing" prompt.
     Preview either phase on any date with ?sd2_phase=live or ?sd2_phase=prelaunch (webflow.io only). */
  var PHASE = (PAGE.getAttribute("data-sd2-phase") || "").toLowerCase();
  var LAUNCH = Date.parse(PAGE.getAttribute("data-sd2-launch") || "") || 0;
  var MS_PLAN = PAGE.getAttribute("data-sd2-ms-plan") || "";
  var PHASED = PHASE === "prelaunch" || PHASE === "live";
  var PRE = PHASE === "prelaunch" && !(LAUNCH && Date.now() >= LAUNCH);
  /* DEMO MODE (rebuilt 15 Oct). Two ways to show the whole flow to someone while the real
     page is still pre-launch and gated:
       ?sd2_demo=gated   the live page WITH the gate: the selector is blurred and prices are
                         hidden until you sign up (Memberstack sandbox on webflow.io), then
                         reserve. "reserve" is kept as an alias for old links.
       ?sd2_demo=open    the live page with NO gate: prices and reserve straight away.
       ?sd2_demo=off     ends it.
     It sticks for the tab (sessionStorage), survives reloads and the trip to /reserve-flow,
     Payfast and back, and shows a pill that switches mode, signs a demo member out and exits.
     WEBFLOW.IO ONLY. On www the parameter is ignored and any stored demo is cleared, and so is
     ?sd2_phase - otherwise anyone could open reservations on production before launch.
     Everything a staging reservation does is a rehearsal, enforced in Xano rather than here
     (resolve_reservation_mode): Payfast sandbox always, no home held, the CMS reserved/sold
     switches never touched, no live member created, reference RES-TEST-SAN-nnn. */
  var STAGING = /\.webflow\.io$/i.test(String(w.location.hostname || ""));
  var DEMO_KEY = "sd2_demo";
  var demoQ = /[?&]sd2_demo=(gated|reserve|open|off)\b/.exec(w.location.search);
  var DEMO = "";
  try {
    if (!STAGING || (demoQ && demoQ[1] === "off")) { w.sessionStorage.removeItem(DEMO_KEY); }
    else if (demoQ) { w.sessionStorage.setItem(DEMO_KEY, demoQ[1] === "open" ? "open" : "gated"); }
    DEMO = STAGING ? (w.sessionStorage.getItem(DEMO_KEY) || "") : "";
  } catch (e) { DEMO = STAGING && demoQ && demoQ[1] !== "off" ? (demoQ[1] === "open" ? "open" : "gated") : ""; }
  if (DEMO === "reserve") { DEMO = "gated"; }
  var forced = (STAGING && /[?&]sd2_phase=(prelaunch|live)\b/.exec(w.location.search)) || (PHASED && DEMO ? [0, "live"] : null);
  if (PHASED && forced) { PRE = forced[1] === "prelaunch"; }
  var GATED = PHASED && (PRE || (DEMO !== "open" && (PAGE.getAttribute("data-sd2-gate") || "").toLowerCase() !== "off"));
  if (PHASED && DEMO) {
    var addPill = function () {
      var path = w.location.pathname;
      var pill = d.createElement("div");
      pill.className = "sd2_demo_pill";
      pill.setAttribute("role", "status");
      pill.setAttribute("style", "position:fixed;left:12px;top:84px;z-index:9998;display:flex;flex-wrap:wrap;align-items:center;gap:.25rem .75rem;" +
        "max-width:calc(100vw - 24px);padding:.55rem .9rem;border-radius:14px;background:#1C1A17;color:#FCFAF7;" +
        "font:500 .6875rem/1.35 Manrope,sans-serif;letter-spacing:.03em;box-shadow:0 8px 24px rgba(28,26,23,.3)");
      var link = function (label, href, onClick) {
        var a = d.createElement("a");
        a.textContent = label;
        a.href = href;
        a.setAttribute("style", "color:#C79A6E;font-weight:700;text-decoration:none;white-space:nowrap");
        if (onClick) { a.addEventListener("click", onClick); }
        return a;
      };
      var b = d.createElement("b");
      b.textContent = DEMO === "open" ? "Demo · open" : "Demo · gated";
      b.setAttribute("style", "font-weight:700;color:#FCFAF7;white-space:nowrap");
      var note = d.createElement("span");
      note.textContent = "Test payments only · nothing is reserved";
      note.setAttribute("style", "opacity:.7;white-space:nowrap");
      pill.appendChild(b);
      pill.appendChild(note);
      pill.appendChild(link(DEMO === "open" ? "Switch to gated" : "Switch to open", path + "?sd2_demo=" + (DEMO === "open" ? "gated" : "open")));
      if (DEMO === "gated") {
        /* To show the gate from the start again, the demo member has to be signed out. */
        var out = link("Sign out", "#", function (e) {
          e.preventDefault();
          var go = function () { w.location.reload(); };
          try { w.$memberstackDom.logout().then(go, go); } catch (err) { go(); }
        });
        out.className = "sd2_demo_signout";
        pill.appendChild(out);
      }
      pill.appendChild(link("Exit demo", path + "?sd2_demo=off"));
      var css = d.createElement("style");
      css.textContent = "html:not(.sd2-signed-in) .sd2_demo_signout{display:none}";
      (d.head || d.documentElement).appendChild(css);
      d.body.appendChild(pill);
    };
    if (d.readyState === "loading") { d.addEventListener("DOMContentLoaded", addPill); } else { addPill(); }
  }
  if (GATED) { d.documentElement.classList.add("sd2-gated"); }
  if (PHASED && !PRE) { d.documentElement.classList.add("sd2-live"); }
  if (PRE) {
    d.documentElement.classList.add("sd2-prelaunch");
    /* heartland-reserve.js arms itself on [data-hl-entry] and then owns every submit of
       #reservation-form (posts to Xano, sends the buyer to /reserve-flow). Before launch
       that form is the waitlist, so the marker is parked here. This runs while the page
       is still parsing and the reserve script binds on DOMContentLoaded, so it finds no
       marker and stands aside. At launch nothing needs undoing: the phase changes and the
       marker is simply left alone. */
    qsa("[data-hl-entry]").forEach(function (el) {
      el.setAttribute("data-hl-entry-paused", el.getAttribute("data-hl-entry") || "");
      el.removeAttribute("data-hl-entry");
    });
  }
  /* The development's "from" price: the cheapest home still available. Before launch it is
     the only price the page shows — per-home prices are released at launch. */
  function fromPrice() {
    if (XP) { return FROM.dev; }
    var av = UNITS.filter(function (u) { return u.status === "Available" && u.price; });
    var pool = av.length ? av : UNITS.filter(function (u) { return u.price; });
    return pool.length ? Math.min.apply(null, pool.map(function (u) { return u.price; })) : 0;
  }

  /* Scrolling is the browser's job. Anything with a destination on this page is a plain
     <a href="#id">; this helper is only for jumps JS starts itself (picking a home on a
     phone). Both land the same way, because html{scroll-padding-top} owns the nav offset
     rather than a magic number in here. */
  /* A .sd2_reveal that has not fired yet is sitting 26px low. Scroll to something inside one
     and it lands 26px off, because the reveal then animates it up under your feet. So finish
     the reveal first, without the transition, and only then measure. */
  function settleReveal(el) {
    var r = el && el.closest ? el.closest(".sd2_reveal") : null;
    if (!r || r.classList.contains("is-inview")) { return; }
    r.style.transition = "none";
    r.classList.add("is-inview");
    void r.offsetWidth;
    r.style.transition = "";
  }

  function scrollToEl(el) {
    if (!el) { return; }
    el.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  }

  /* Webflow's smoothScroll module delegates a click handler on `document` for every
     a[href*="#"], preventDefault()s it and runs its own easing to window.scroll(). That is
     what made in-page links feel scripted, and it also bypasses scroll-padding-top, so every
     anchor landed with the fixed nav covering the top of the section.

     Stopping propagation AT THE LINK keeps the event away from that handler on document while
     the link's own listeners still run, and nothing calls preventDefault, so the browser does
     the fragment navigation itself: native easing from `scroll-behavior`, and the offset from
     `scroll-padding-top` on <html>, which clears the fixed nav on every breakpoint.

     It has to be a BUBBLE listener. Chrome runs a target's capture listeners in the capture
     pass and its bubble listeners in the bubble pass, so stopping propagation from a capture
     listener here also kills every other handler on the same link — which silently disabled
     the explore opener. In the bubble phase the flag only stops the event reaching document. */
  (function nativeAnchors() {
    qsa('a[href^="#"]').forEach(function (a) {
      var href = a.getAttribute("href");
      if (!href || href === "#" || !qs(href)) { return; }
      a.addEventListener("click", function (e) {
        // A .sd2_reveal that has not fired yet sits 26px low; finish it before the browser
        // measures where to land, or the anchor lands 26px short (the detail card did).
        settleReveal(qs(href));
        e.stopPropagation();
      }, false);
    });
  })();

  /* A CTA that scrolls to the reservation form puts the cursor in its first field once the
     scroll lands. Capture on window hears every click before anything can stop it; the check
     waits a tick so a CTA that some other handler took over (the sign-up gate, the waitlist
     flow) - preventDefault() - is left alone. Focus waits for the scroll to finish: focusing
     mid-scroll would cut the smooth scroll short. Reads href at click time, so CTAs whose
     href is rewritten later (live copy, the detail card) are covered too. */
  (function focusFormOnArrive() {
    var form = qs("#reservation-form");
    if (!form) { return; }
    function firstField() {
      return qsa("input, select, textarea", form).filter(function (f) {
        var t = (f.type || "").toLowerCase();
        return !f.disabled && !f.readOnly && f.tabIndex !== -1 && f.offsetParent !== null &&
          !/^(hidden|submit|button|reset|image)$/.test(t);
      })[0] || null;
    }
    function goesToForm(a) {
      var href = a.getAttribute("href") || "";
      if (href.charAt(0) !== "#" || href.length < 2) { return false; }
      var t = null;
      try { t = qs(href); } catch (err) { return false; }
      return !!t && (t === form || t.contains(form));
    }
    function focusWhenSettled() {
      var done = false, timer;
      function go() {
        if (done) { return; }
        done = true;
        clearTimeout(timer);
        w.removeEventListener("scrollend", go);
        var f = firstField();
        if (f) { try { f.focus({ preventScroll: true }); } catch (err) { f.focus(); } }
      }
      if ("onscrollend" in w) { w.addEventListener("scrollend", go); }
      // No scrollend (Safari) or no scroll at all (already there): fall back to a timer.
      timer = setTimeout(go, reduceMotion ? 50 : 1200);
    }
    w.addEventListener("click", function (e) {
      var a = e.target.closest && e.target.closest("a[href]");
      if (!a || !goesToForm(a)) { return; }
      setTimeout(function () { if (!e.defaultPrevented) { focusWhenSettled(); } }, 0);
    }, true);
  })();

  /* ----------------------------------------------------------- 1. reveals */
  (function reveals() {
    var els = qsa(".sd2_reveal");
    if (!els.length) { return; }
    if (!("IntersectionObserver" in w) || reduceMotion) {
      els.forEach(function (el) { el.classList.add("is-inview"); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) { return; }
        e.target.classList.add("is-inview");
        io.unobserve(e.target);
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -8% 0px" });
    els.forEach(function (el, i) {
      var r = el.getBoundingClientRect();
      if (r.top < w.innerHeight && r.bottom > 0) { el.classList.add("is-inview"); return; }
      el.style.transitionDelay = ((i % 4) * 90) + "ms";
      io.observe(el);
    });
  })();

  /* ----------------------------------------------------------- 2. parallax */
  (function parallax() {
    var els = qsa("[data-parallax]");
    if (!els.length || reduceMotion) { return; }
    var raf = null;
    function paint() {
      var vh = w.innerHeight;
      els.forEach(function (el) {
        var host = el.parentElement, r = host.getBoundingClientRect();
        if (r.bottom < -vh || r.top > vh * 2) { return; }
        var speed = parseFloat(el.getAttribute("data-parallax")) || 0;
        var progress = (r.top + r.height / 2 - vh / 2) / vh;
        el.style.transform = "translate3d(0," + (-progress * speed * r.height).toFixed(1) + "px,0)";
      });
      raf = null;
    }
    on(w, "scroll", function () { if (!raf) { raf = w.requestAnimationFrame(paint); } }, { passive: true });
    on(w, "resize", paint);
    paint();
  })();

  /* ----------------------------------------------------------- 3. nav */
  (function nav() {
    var el = qs("[data-sd2-nav]");
    if (!el) { return; }
    var cta = qs(".sd2_nav_cta", el);
    var was = null;
    function sync() {
      var scrolled = w.pageYOffset > w.innerHeight * 0.7;
      if (scrolled === was) { return; }
      was = scrolled;
      el.classList.toggle("is-scrolled", scrolled);
      if (cta) { cta.classList.toggle("is-scrolled", scrolled); }
    }
    on(w, "scroll", sync, { passive: true });
    sync();

    /* Tablet and phone (<=991px): the links are a sheet under the bar, opened by the menu
       button. Both are Designer elements styled with Webflow classes (tablet breakpoint):
       button[data-sd2-nav-toggle] (.sd2_nav_burger, two .sd2_nav_burger_line) and
       .sd2_nav_links. This only toggles the .is-open combo on the nav, the links, the CTA
       and the two lines. The primary CTA is not part of the sheet - it stays in the bar. */
    var btn = qs("[data-sd2-nav-toggle]", el), links = qs(".sd2_nav_links", el);
    if (!btn || !links) { return; }
    var mq = w.matchMedia ? w.matchMedia("(max-width: 991px)") : null;
    var parts = [el, links, btn].concat(qsa(".sd2_nav_burger_line", btn));
    if (cta) { parts.push(cta); }
    function isOpen() { return el.classList.contains("is-open"); }
    function setOpen(open) {
      open = !!open && (!mq || mq.matches);
      parts.forEach(function (p) { p.classList.toggle("is-open", open); });
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      btn.setAttribute("aria-label", open ? "Close menu" : "Menu");
    }
    on(btn, "click", function (e) { e.preventDefault(); setOpen(!isOpen()); });
    // On the links themselves, not delegated: nativeAnchors() stops in-page links bubbling.
    qsa("a", links).forEach(function (a) {
      on(a, "click", function (e) {
        // The sheet's own Sign Out row (signed-in members) presses the real button.
        if (a.hasAttribute("data-sd2-nav-out")) {
          e.preventDefault();
          var real = qs(".sd2_nav_out", el);
          if (real) { real.click(); }
        }
        setOpen(false);
      });
    });
    on(d, "keydown", function (e) {
      if ((e.key === "Escape" || e.keyCode === 27) && isOpen()) { setOpen(false); btn.focus(); }
    });
    d.addEventListener("click", function (e) {
      if (isOpen() && !el.contains(e.target)) { setOpen(false); }
    }, true);
    if (mq) {
      var back = function () { if (!mq.matches) { setOpen(false); } };
      if (mq.addEventListener) { mq.addEventListener("change", back); } else if (mq.addListener) { mq.addListener(back); }
    }
  })();

  /* ----------------------------------------------------------- 4. videos */
  function attachVideo(v, whenVisible) {
    if (!v || v.getAttribute("src")) { return; }
    if (reduceMotion) { return; }
    if (navigator.connection && navigator.connection.saveData) { return; }
    var dsd = v.dataset, src;
    if (w.matchMedia("(max-width: 767px)").matches) { src = dsd.srcMobile || dsd.srcTablet || dsd.srcDesktop; }
    else if (w.matchMedia("(max-width: 1279px)").matches) { src = dsd.srcTablet || dsd.srcDesktop; }
    else { src = dsd.srcDesktop; }
    if (!src) { return; }
    function go() {
      if (v.getAttribute("src")) { return; }
      // Webflow drops `muted` and `loop` from custom attributes when it publishes, and an unmuted
      // video is never allowed to autoplay — so the flags are set here, before play().
      v.muted = true; v.defaultMuted = true; v.loop = true;
      v.setAttribute("muted", ""); v.setAttribute("loop", ""); v.setAttribute("playsinline", "");
      v.addEventListener("playing", function () { v.classList.add("is-playing"); }, { once: true });
      v.setAttribute("src", src);
      v.load();
      if (!userPaused(v)) { var p = v.play(); if (p && p.catch) { p.catch(function () {}); } }
      log("video attached", src);
    }
    if (whenVisible && "IntersectionObserver" in w) {
      var io = new IntersectionObserver(function (es) {
        if (es[0].isIntersecting) { io.disconnect(); go(); }
      }, { rootMargin: "200px 0px" });
      io.observe(v);
    } else { go(); }
  }
  (function videos() {
    var hero = qs("[data-hero-video] video");
    // Poster: swap in the portrait crop on phones, before the browser fetches the wide one twice.
    var poster = qs("[data-hero-video] img");
    if (hero && poster && w.matchMedia("(max-width: 767px)").matches && hero.dataset.posterMobile) {
      poster.removeAttribute("srcset"); poster.removeAttribute("sizes");
      poster.src = hero.dataset.posterMobile;
    }
    function boot() {
      attachVideo(hero, false);
      qsa("[data-sd2-video]").forEach(function (v) { attachVideo(v, true); });
    }
    if (d.readyState === "complete") { boot(); } else { on(w, "load", boot); }
  })();

  /* ----------------------------------------------------------- 5. life chapters
     30 Sep (fourth pass): the chapters are Designer elements — .sd2_life_flow > .sd2_life_ch
     (data-sd2-ch, data-side, data-cpos) > .sd2_life_fig > img.sd2_life_slide, and
     .sd2_life_copy > .sd2_life_num + .sd2_life_cap. Placement per chapter is CSS in the page
     footer keyed on data-sd2-ch. This only drives the drift: --p goes 0 (entering the viewport)
     to 1 (leaving) on each chapter, --r is the render's native ratio, the fixed rail of dots
     shows while the section is on screen, and a dot scrolls to its chapter. */
  (function life() {
    var root = qs("[data-sd2-life]");
    if (!root) { return; }
    var chs = qsa(".sd2_life_ch", root), dots = qsa(".sd2_life_dot", root), rail = qs(".sd2_life_rail", root);
    if (!chs.length) { return; }
    chs.forEach(function (c, i) {
      var img = qs(".sd2_life_slide", c);
      if (!img) { return; }
      img.classList.remove("is-active");
      // 1 Oct: a chapter carrying data-video (+ data-video-m for phones, data-poster) plays a
      // muted loop from R2 instead of the render. The Designer <img> stays as the poster (it
      // still sets --r and is what paints first); the <video> is added behind the same class
      // so it inherits the cover/drift rules, and fades in once it is actually playing.
      var vid = c.getAttribute("data-video"), poster = c.getAttribute("data-poster");
      if (vid && poster && img.tagName === "IMG") {
        img.removeAttribute("srcset"); img.removeAttribute("sizes"); img.src = poster;
      }
      if (img.tagName === "IMG") { img.setAttribute("decoding", "async"); if (i < 2) { img.setAttribute("loading", "eager"); } if (!vid) { img.setAttribute("sizes", "(max-width: 991px) 94vw, 60vw"); } }
      var setRatio = function () { if (img.naturalWidth && img.naturalHeight) { c.style.setProperty("--r", (img.naturalWidth / img.naturalHeight).toFixed(4)); } };
      if (img.complete) { setRatio(); } else { on(img, "load", setRatio); }
      if (vid) { lifeVideo(c, img, vid); }
    });
    function lifeVideo(c, img, src) {
      if (reduceMotion) { return; }
      if (navigator.connection && navigator.connection.saveData) { return; }
      if (w.matchMedia("(max-width: 767px)").matches && c.getAttribute("data-video-m")) { src = c.getAttribute("data-video-m"); }
      var v = d.createElement("video");
      v.className = "sd2_life_slide sd2_life_video";
      v.muted = true; v.defaultMuted = true; v.loop = true;
      v.setAttribute("muted", ""); v.setAttribute("loop", ""); v.setAttribute("playsinline", ""); v.setAttribute("preload", "none");
      v.setAttribute("aria-hidden", "true"); v.tabIndex = -1;
      if (img.style.objectPosition) { v.style.objectPosition = img.style.objectPosition; }
      v.style.opacity = "0"; v.style.transition = "opacity .9s ease";
      v.addEventListener("playing", function () { v.style.opacity = "1"; }, { once: true });
      img.parentNode.insertBefore(v, img.nextSibling);
      var started = false;
      function play() {
        if (userPaused(v)) { return; }
        if (!started) { started = true; v.setAttribute("src", src); v.load(); log("life video", src); }
        var p = v.play(); if (p && p.catch) { p.catch(function () {}); }
      }
      if ("IntersectionObserver" in w) {
        var io = new IntersectionObserver(function (es) {
          es.forEach(function (e) { if (e.isIntersecting) { play(); } else if (started) { v.pause(); } });
        }, { rootMargin: "60% 0px" });
        io.observe(c);
      } else { play(); }
    }
    var cur = -1, ticking = false;
    function sync() {
      ticking = false;
      var vh = w.innerHeight, rr = root.getBoundingClientRect(), best = 0, bestD = Infinity;
      if (rail) { rail.classList.toggle("is-on", rr.top < vh * 0.6 && rr.bottom > vh * 0.4); }
      chs.forEach(function (c, i) {
        var r = c.getBoundingClientRect();
        if (r.bottom < -vh || r.top > vh * 2) { return; }
        var p = Math.min(1, Math.max(0, (vh - r.top) / (vh + r.height)));
        c.style.setProperty("--p", p.toFixed(4));
        var dd = Math.abs(r.top + r.height / 2 - vh / 2);
        if (dd < bestD) { bestD = dd; best = i; }
      });
      if (best !== cur) { cur = best; dots.forEach(function (a, i) { a.classList.toggle("is-current", i === best); }); }
    }
    function onScroll() { if (!ticking) { ticking = true; w.requestAnimationFrame(sync); } }
    dots.forEach(function (a, i) {
      on(a, "click", function (e) {
        e.preventDefault();
        var c = chs[i]; if (!c) { return; }
        var top = c.getBoundingClientRect().top + w.pageYOffset - Math.max(0, (w.innerHeight - c.offsetHeight) / 2);
        w.scrollTo({ top: top, behavior: reduceMotion ? "auto" : "smooth" });
      });
    });
    on(w, "scroll", onScroll, { passive: true });
    on(w, "resize", sync);
    sync();
  })();

  /* ----------------------------------------------------------- 6. inside (renders explorer)
     Section 02 since 29 Sep 2026. A list of rooms drives a stage of renders; each render carries
     markers (.sd2_in_hs with data-x/data-y as % of the IMAGE, data-dir up|down, data-len px,
     data-side left|right) whose label and description are Designer copy. The flythrough video is
     the first item and plays only while it is the one on the stage. On phones the list becomes
     a chip row, the stage swipes, and the markers draw in when the stage scrolls into view.
     Since 2 Oct 2026 the video is a chaptered flythrough (one R2 file per unit type) with a
     scene rail under the stage; picking a still drops the rail and the picture takes the
     whole column. See `fly` below. */
  (function inside() {
    var root = qs("[data-sd2-inside]");
    if (!root) { return; }
    var stage = qs("[data-sd2-in-stage]", root), wrap = qs("[data-sd2-in-wrap]", root);
    var pics = qsa("[data-sd2-in-pic]", root), items = qsa("[data-sd2-in-item]", root);
    if (!stage || !wrap || !pics.length) { return; }
    var caps = { k: qs("[data-sd2-in-cap=k]", root), t: qs("[data-sd2-in-cap=t]", root), i: qs("[data-sd2-in-cap=i]", root) };
    var phone = function () { return w.matchMedia("(max-width: 991px)").matches; };
    var cur = -1, timers = [], chips = [], prog;

    // veil, chips, arrows, progress
    var veil = d.createElement("div"); veil.className = "sd2_in_veil"; stage.insertBefore(veil, qs(".sd2_in_cap", stage));
    var chipRow = d.createElement("div"); chipRow.className = "sd2_in_chips"; chipRow.setAttribute("role", "tablist");
    stage.parentNode.insertBefore(chipRow, stage);
    var progWrap = d.createElement("div"); progWrap.className = "sd2_in_progress"; prog = d.createElement("i"); progWrap.appendChild(prog); stage.appendChild(progWrap);
    ["prev", "next"].forEach(function (k) {
      var b = d.createElement("button"); b.type = "button"; b.className = "sd2_in_nav is-" + k;
      b.setAttribute("aria-label", k === "prev" ? "Previous room" : "Next room"); b.textContent = k === "prev" ? "‹" : "›";
      on(b, "click", function () { if (fly && fly.active()) { fly.step(k === "prev" ? -1 : 1); return; } show((cur + (k === "prev" ? -1 : 1) + pics.length) % pics.length); });
      stage.appendChild(b);
    });

    // data-focus-m: a second focal point for phones, where the stage is portrait and a
    // landscape render loses both sides (keeps the marked detail inside the crop)
    var small = function () { return w.matchMedia("(max-width: 767px)").matches; };
    var focusOf = function (pic) { return (small() && pic.getAttribute("data-focus-m")) || pic.getAttribute("data-focus") || "50% 50%"; };
    var applyFocus = function () { pics.forEach(function (pic) { var im = qs("img", pic); if (im) { im.style.objectPosition = focusOf(pic); } }); };
    pics.forEach(function (pic, i) {
      var img = qs("img", pic);
      if (img && i > 2) { img.setAttribute("loading", "lazy"); }
      // marker anatomy: dot + line before the Designer's label/description
      qsa(".sd2_in_hs", pic).forEach(function (h) {
        var dir = h.getAttribute("data-dir") || "up", side = h.getAttribute("data-side") || "";
        h.style.setProperty("--len", (num(h.getAttribute("data-len")) || 64) + "px");
        if (dir === "down") { h.classList.add("is-down"); }
        if (side === "left") { h.classList.add("is-left"); } else if (side === "right") { h.classList.add("is-right"); }
        var dot = d.createElement("button"); dot.type = "button"; dot.className = "sd2_in_dot";
        dot.setAttribute("aria-label", text(qs(".sd2_in_hs_label", h)) || "Detail");
        var line = d.createElement("i"); line.className = "sd2_in_line";
        h.insertBefore(line, h.firstChild); h.insertBefore(dot, h.firstChild);
        var toggle = function (e) {
          e.stopPropagation();
          var open = h.classList.contains("is-open");
          qsa(".sd2_in_hs.is-open", root).forEach(function (x) { x.classList.remove("is-open"); });
          if (!open) { h.classList.add("is-open"); clampDesc(h); }
          pic.classList.toggle("has-open", !open);
        };
        on(dot, "click", toggle);
        on(qs(".sd2_in_hs_label", h), "click", toggle);
      });
      var chip = d.createElement("button"); chip.type = "button"; chip.className = "sd2_in_chip"; chip.setAttribute("role", "tab");
      chip.textContent = (pic.getAttribute("data-sd2-in-pic") === "video" ? "▶ " : "") + (pic.getAttribute("data-t") || "");
      on(chip, "click", function () { show(i); });
      chipRow.appendChild(chip); chips.push(chip);
    });
    items.forEach(function (it, i) {
      on(it, "click", function (e) { e.preventDefault(); show(i); });
      // the numbers clash with the section numbering: rooms get a dot, the video keeps its play mark
      var n = qs(".sd2_in_item_n", it);
      if (n && /^\d+$/.test(text(n))) { n.textContent = ""; n.classList.add("is-dot"); }
    });

    // The markers sit on the IMAGE, not on the box: work out where object-fit:cover put it.
    function fit(pic) {
      var img = qs("img", pic);
      if (!img || !img.naturalWidth) { return; }
      var W = pic.clientWidth, H = pic.clientHeight, ir = img.naturalWidth / img.naturalHeight, br = W / H;
      var f = focusOf(pic).split(/\s+/), fx = num(f[0]) / 100, fy = num(f[1] || "50%") / 100;
      var x = 0, y = 0, iw = W, ih = H;
      if (ir > br) { ih = H; iw = H * ir; x = (W - iw) * fx; } else { iw = W; ih = W / ir; y = (H - ih) * fy; }
      // a marker whose point falls outside the crop (portrait stage on a phone) is hidden,
      // not clamped: a label pointing at nothing is worse than no label
      var pr = pic.getBoundingClientRect(), sr = stage.getBoundingClientRect();
      qsa(".sd2_in_hs", pic).forEach(function (h) {
        var hx = x + iw * num(h.getAttribute("data-x")) / 100, hy = y + ih * num(h.getAttribute("data-y")) / 100;
        h.style.left = hx.toFixed(1) + "px";
        h.style.top = hy.toFixed(1) + "px";
        var ax = pr.left + hx, ay = pr.top + hy;
        h.classList.toggle("is-off", ax < sr.left + 10 || ax > sr.right - 10 || ay < sr.top + 10 || ay > sr.bottom - 10);
      });
    }
    // Labels and descriptions must never leave the stage: nudge them back inside.
    function clampLabels(pic) {
      var sr = stage.getBoundingClientRect();
      // the arrow buttons (top-right on phones) are obstacles too: a label under them slides left
      var navs = qsa(".sd2_in_nav", stage).filter(function (n) { return n.offsetParent !== null; }).map(function (n) { return n.getBoundingClientRect(); });
      qsa(".sd2_in_hs", pic).forEach(function (h) {
        var t = qs(".sd2_in_hs_label", h); if (!t) { return; }
        t.style.setProperty("--shift", "0px");
        // a label that would leave the stage (a dot near the top or bottom of the crop) flips to
        // the other side of its dot, line and all
        h.classList.toggle("is-down", (h.getAttribute("data-dir") || "up") === "down");
        var b0 = t.getBoundingClientRect();
        if (!h.classList.contains("is-down") && b0.top < sr.top + 8) { h.classList.add("is-down"); }
        else if (h.classList.contains("is-down") && b0.bottom > sr.bottom - 8) { h.classList.remove("is-down"); }
        var b = t.getBoundingClientRect(), dx = 0;
        if (b.left < sr.left + 8) { dx = sr.left + 8 - b.left; } else if (b.right > sr.right - 8) { dx = sr.right - 8 - b.right; }
        navs.forEach(function (n) {
          if (b.top < n.bottom + 4 && b.bottom > n.top - 4 && b.left + dx < n.right + 4 && b.right + dx > n.left - 4) {
            var want = n.left - 8 - b.right;
            if (b.left + want >= sr.left + 8) { dx = want; }
          }
        });
        t.style.setProperty("--shift", dx.toFixed(1) + "px");
      });
    }
    // Two labels that would sit on top of each other (a phone crop pushes them together):
    // the later one keeps its dot and line but loses its label until it is opened.
    function uncrowd(pic) {
      var kept = [];
      qsa(".sd2_in_hs", pic).forEach(function (h) {
        h.classList.remove("is-crowd");
        if (h.classList.contains("is-off")) { return; }
        var t = qs(".sd2_in_hs_label", h); if (!t) { return; }
        var b = t.getBoundingClientRect(), hit = kept.some(function (k) {
          return b.left < k.right + 4 && b.right > k.left - 4 && b.top < k.bottom + 4 && b.bottom > k.top - 4;
        });
        if (hit) { h.classList.add("is-crowd"); } else { kept.push(b); }
      });
    }
    function clampDesc(h) {
      var sr = stage.getBoundingClientRect(), t = qs(".sd2_in_hs_desc", h); if (!t) { return; }
      var cap = qs(".sd2_in_cap", stage), bottom = cap ? Math.min(sr.bottom, cap.getBoundingClientRect().top) : sr.bottom;
      t.style.setProperty("--dshift", "0px"); h.classList.remove("is-flip");
      var b = t.getBoundingClientRect(), dx = 0;
      if (b.left < sr.left + 8) { dx = sr.left + 8 - b.left; } else if (b.right > sr.right - 8) { dx = sr.right - 8 - b.right; }
      t.style.setProperty("--dshift", dx.toFixed(1) + "px");
      // vertically: a description that would leave the stage or cover the caption flips to the other side of the dot
      if (b.bottom > bottom - 8 || b.top < sr.top + 8) { h.classList.add("is-flip"); }
    }
    function drawMarkers(pic, delay) {
      var hs = qsa(".sd2_in_hs", pic);
      var go = function () {
        fit(pic); clampLabels(pic); uncrowd(pic);
        hs.forEach(function (h, k) { timers.push(setTimeout(function () { h.classList.add("is-in"); }, (delay || 0) + k * 260)); });
      };
      var img = qs("img", pic);
      if (img && !img.complete) { img.addEventListener("load", go, { once: true }); } else { go(); }
    }
    var video = qs("video", root);
    if (video) { video.removeAttribute("data-sd2-video"); }   // module 4 must not autoplay it off-stage
    // ---- flythrough: one chaptered video per unit type, a scene rail under the stage ----
    // Scenes come from the Designer: data-fly-base (R2 folder) and data-fly-a / data-fly-b
    // ("Name@start,Name@start,…" in seconds) on the video pic. Files follow the bucket
    // convention: sh-fly-{a|b}-1x1-{1080|720}.mp4, sh-fly-{a|b}-poster.webp, sh-fly-{a|b}-s{nn}.webp.
    var fly = (function () {
      var vpic = pics.filter(function (p) { return p.getAttribute("data-sd2-in-pic") === "video"; })[0];
      var v = vpic && qs("video", vpic), base = vpic && vpic.getAttribute("data-fly-base");
      if (!v || !base || !vpic.getAttribute("data-fly-a")) { return null; }
      var media = d.createElement("div"); media.className = "sd2_in_media";
      stage.parentNode.insertBefore(media, stage); media.appendChild(stage);
      var TYPES = {}, order = [];
      ["a", "b"].forEach(function (t) {
        var raw = vpic.getAttribute("data-fly-" + t); if (!raw) { return; }
        var sc = raw.split(",").map(function (s) { var m = s.trim().match(/^(.*)@([\d.]+)$/); return m ? { n: m[1].trim(), start: +m[2] } : null; }).filter(Boolean);
        sc.forEach(function (c, i) { c.end = i + 1 < sc.length ? sc[i + 1].start : null; });
        TYPES[t] = sc; order.push(t);
      });
      var type = order[0], CH = TYPES[type], on = false, playing = false, cur = -1, raf = null, userPaused = false, total = 0;
      var fmt = function (s) { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ":" + ("0" + (s % 60)).slice(-2); };
      var file = function (t, k) { return base + "sh-fly-" + t + "-" + k; };
      var chapAt = function (t) { var i = 0; for (var j = 0; j < CH.length; j++) { if (t >= CH[j].start - 0.05) { i = j; } } return i; };
      var dur = function (c) { return (c.end !== null ? c.end : total || c.start) - c.start; };

      // stage controls: play/pause, segmented bar
      var play = d.createElement("button"); play.type = "button"; play.className = "sd2_in_play"; play.setAttribute("aria-label", "Play");
      play.innerHTML = '<svg viewBox="0 0 24 24" data-ico="play"><path d="M8 5v14l11-7z"/></svg><svg viewBox="0 0 24 24" data-ico="pause" hidden><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>';
      stage.appendChild(play);
      var bar = d.createElement("div"); bar.className = "sd2_in_bar"; bar.setAttribute("role", "slider"); bar.setAttribute("aria-label", "Scrub the flythrough"); bar.tabIndex = 0;
      bar.setAttribute("aria-valuemin", "0"); bar.setAttribute("aria-valuemax", "0"); bar.setAttribute("aria-valuenow", "0");
      stage.appendChild(bar);
      var cap = qs(".sd2_in_cap", stage);
      // phones: the bar and the running caption sit under the video, not over it
      var under = d.createElement("div"); under.className = "sd2_in_under";
      var ucap = d.createElement("div"); ucap.className = "sd2_in_under_cap"; ucap.innerHTML = "<span></span><span></span>";
      under.appendChild(ucap); media.appendChild(under);
      var phoneQ = w.matchMedia("(max-width: 991px)");
      function place() { var host = phoneQ.matches ? under : stage; if (bar.parentNode !== host) { host.insertBefore(bar, host.firstChild); } }
      // rail under the stage
      var rail = d.createElement("div"); rail.className = "sd2_in_rail";
      var head = d.createElement("div"); head.className = "sd2_in_rail_h";
      var lab = d.createElement("span"); lab.className = "sd2_in_rail_lab"; lab.innerHTML = "Flythrough <small><b></b><i></i></small>";
      var seg = d.createElement("div"); seg.className = "sd2_in_seg"; seg.setAttribute("role", "group"); seg.setAttribute("aria-label", "Unit type");
      order.forEach(function (t) {
        var b = d.createElement("button"); b.type = "button"; b.textContent = "Type " + t.toUpperCase(); b.setAttribute("data-type", t);
        b.classList.toggle("is-on", t === type); b.setAttribute("aria-pressed", t === type ? "true" : "false");
        on_(b, "click", function () { setType(t); });
        seg.appendChild(b);
      });
      head.appendChild(lab); if (order.length > 1) { head.appendChild(seg); }
      var thumbs = d.createElement("div"); thumbs.className = "sd2_in_thumbs";
      rail.appendChild(head); rail.appendChild(thumbs); media.appendChild(rail);
      place();
      var ths = [], segs = [];
      function on_(el, ev, fn, o) { el.addEventListener(ev, fn, o || false); }
      function buildRail() {
        thumbs.innerHTML = ""; bar.innerHTML = ""; ths = []; segs = [];
        CH.forEach(function (c, i) {
          var b = d.createElement("button"); b.type = "button"; b.className = "sd2_in_th";
          b.innerHTML = '<span class="sd2_in_th_im"><img alt="" loading="lazy"><span class="sd2_in_th_prog"></span></span><span class="sd2_in_th_lbl"><span></span><em></em></span>';
          qs("img", b).src = file(type, "s" + ("0" + (i + 1)).slice(-2) + ".webp");
          qs(".sd2_in_th_lbl span", b).textContent = c.n;
          qs(".sd2_in_th_lbl em", b).textContent = fmt(dur(c));
          b.setAttribute("aria-label", "Play from " + c.n);
          on_(b, "click", function () { go(i); });
          thumbs.appendChild(b); ths.push(b);
          var s = d.createElement("i"); s.style.setProperty("--w", String(Math.max(1, dur(c)))); s.innerHTML = "<b></b>"; bar.appendChild(s); segs.push(s);
        });
        qs("small b", lab).textContent = total ? fmt(total) : ""; qs("small i", lab).textContent = (total ? " · " : "") + CH.length + " scenes";
      }
      function ensureSrc() {
        var want = file(type, "1x1-" + (w.matchMedia("(max-width: 767px)").matches ? "720" : "1080") + ".mp4");
        if (v.getAttribute("src") === want) { return false; }
        v.muted = true; v.defaultMuted = true; v.loop = true;
        v.setAttribute("muted", ""); v.setAttribute("loop", ""); v.setAttribute("playsinline", ""); v.setAttribute("preload", "metadata");
        v.setAttribute("poster", file(type, "poster.webp"));
        v.setAttribute("src", want); v.load();
        return true;
      }
      function seek(t) {
        var go_ = function () { try { v.currentTime = Math.max(0, t); } catch (e) {} paint(); };
        if (v.readyState >= 1) { go_(); } else { v.addEventListener("loadedmetadata", go_, { once: true }); }
      }
      function tryPlay() {
        var p = v.play(); if (p && p.catch) { p.catch(function () {}); }
      }
      function go(i) {
        if (!on) { show(pics.indexOf(vpic)); }
        userPaused = false;
        ensureSrc(); seek(CH[i].start); tryPlay();
      }
      function step(dir) {
        var i = chapAt(v.currentTime || 0);
        if (dir < 0) { seek(v.currentTime - CH[i].start > 2 ? CH[i].start : CH[Math.max(0, i - 1)].start); }
        else { seek(CH[Math.min(CH.length - 1, i + 1)].start); }
      }
      function setType(t) {
        if (t === type || !TYPES[t]) { return; }
        var name = CH[chapAt(v.currentTime || 0)].n, was = playing;
        type = t; CH = TYPES[t]; total = 0; cur = -1;
        qsa("button", seg).forEach(function (b) { var onB = b.getAttribute("data-type") === t; b.classList.toggle("is-on", onB); b.setAttribute("aria-pressed", onB ? "true" : "false"); });
        buildRail();
        var j = 0; CH.forEach(function (c, k) { if (c.n === name) { j = k; } });
        v.removeAttribute("src"); ensureSrc(); seek(CH[j].start);
        if (was || !userPaused) { tryPlay(); }
      }
      function paint() {
        syncPlaying();
        var t = v.currentTime || 0, i = chapAt(t), c = CH[i], D = dur(c) || 1, pf = Math.max(0, Math.min(1, (t - c.start) / D));
        if (i !== cur) {
          cur = i;
          ths.forEach(function (b, k) { b.classList.toggle("is-on", k === i); });
          // Keep the active thumb in view with the least movement: nothing if it is already fully
          // visible, otherwise just enough to bring it in. Measured against the rail itself
          // (offsetLeft is relative to a positioned ancestor and overshot the scene, 2 Oct).
          if (ths[i] && thumbs.scrollWidth > thumbs.clientWidth) {
            var tr = thumbs.getBoundingClientRect(), br = ths[i].getBoundingClientRect(), dx = 0;
            if (br.left < tr.left) { dx = br.left - tr.left - 8; } else if (br.right > tr.right) { dx = br.right - tr.right + 8; }
            if (dx) { thumbs.scrollTo({ left: Math.max(0, thumbs.scrollLeft + dx), behavior: reduceMotion ? "auto" : "smooth" }); }
          }
          if (caps.t) { caps.t.textContent = c.n; }
        }
        if (caps.k) { caps.k.textContent = "Flythrough · " + ("0" + (i + 1)).slice(-2) + " / " + ("0" + CH.length).slice(-2); }
        if (caps.i) { caps.i.textContent = "Type " + type.toUpperCase() + " · " + fmt(t) + " / " + fmt(total); }
        ucap.firstChild.textContent = caps.k ? caps.k.textContent : ""; ucap.lastChild.textContent = caps.i ? caps.i.textContent : "";
        // a11y (14 Oct): the slider reports where the film is (seconds), and the scene by name
        bar.setAttribute("aria-valuemax", String(Math.round(total || 0)));
        bar.setAttribute("aria-valuenow", String(Math.min(Math.round(t), Math.round(total || 0))));
        bar.setAttribute("aria-valuetext", fmt(t) + " of " + fmt(total) + ", " + c.n);
        segs.forEach(function (s, k) { s.style.setProperty("--p", k < i ? "100%" : k === i ? (pf * 100).toFixed(1) + "%" : "0%"); });
        if (ths[i]) { ths[i].style.setProperty("--p", pf.toFixed(3)); }
        if (cap) { stage.style.setProperty("--cap-h", cap.offsetHeight + "px"); }
      }
      function loop() { raf = null; if (!on || !playing) { return; } paint(); raf = w.requestAnimationFrame(loop); }
      function setPlaying(p) {
        playing = p; media.classList.toggle("is-playing", p);
        qs("[data-ico=play]", play).hidden = p; qs("[data-ico=pause]", play).hidden = !p;
        play.setAttribute("aria-label", p ? "Pause" : "Play");
        if (p && !raf) { raf = w.requestAnimationFrame(loop); }
      }
      // The button mirrors the element's real state (not just play/pause events): a play() that the
      // browser refuses, a seek while paused, or a stall must never leave the icon wrong (2 Oct).
      function syncPlaying() { var p = !v.paused && !v.ended; if (p !== playing) { setPlaying(p); } }
      ["play", "playing", "timeupdate", "ended", "emptied"].forEach(function (ev) { on_(v, ev, syncPlaying); });
      on_(v, "pause", function () { syncPlaying(); if (on) { paint(); } });
      on_(v, "loadedmetadata", function () { total = v.duration || 0; buildRail(); cur = -1; paint(); });
      on_(play, "click", function (e) { e.stopPropagation(); if (playing) { userPaused = true; v.pause(); } else { userPaused = false; ensureSrc(); tryPlay(); } });
      // scrub
      var fromX = function (e) { var r = bar.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (total || 0); };
      var drag = false;
      on_(bar, "pointerdown", function (e) { e.stopPropagation(); drag = true; bar.setPointerCapture(e.pointerId); seek(fromX(e)); });
      on_(bar, "pointermove", function (e) { if (drag) { seek(fromX(e)); } });
      on_(bar, "pointerup", function () { drag = false; });
      on_(bar, "pointercancel", function () { drag = false; });
      on_(bar, "click", function (e) { e.stopPropagation(); });
      on_(bar, "keydown", function (e) { if (e.key === "ArrowRight") { seek((v.currentTime || 0) + 5); } else if (e.key === "ArrowLeft") { seek((v.currentTime || 0) - 5); } });
      // autoplay while on stage and in view, pause off screen (muted, like the hero)
      if ("IntersectionObserver" in w) {
        new IntersectionObserver(function (es) {
          if (!on) { return; }
          if (es[0].isIntersecting) { if (!userPaused && !reduceMotion && !(navigator.connection && navigator.connection.saveData)) { ensureSrc(); tryPlay(); } }
          else if (playing) { v.pause(); }
        }, { threshold: 0.35 }).observe(stage);
      }
      on_(w, "resize", function () { place(); if (on) { paint(); } });
      buildRail();
      return {
        enter: function () {
          on = true; cur = -1; media.classList.add("is-fly");
          ensureSrc(); paint();
          var r = stage.getBoundingClientRect();
          if (r.bottom > 0 && r.top < w.innerHeight && !userPaused && !reduceMotion) { tryPlay(); }
        },
        leave: function () { on = false; media.classList.remove("is-fly"); if (playing) { v.pause(); } },
        active: function () { return on; },
        step: step,
        // "See the flythrough" on the type cards: jump to the video on this unit type and play from the top
        open: function (t) {
          if (!on) { show(pics.indexOf(vpic)); }
          if (TYPES[t] && t !== type) { setType(t); }
          userPaused = false; ensureSrc(); seek(0); tryPlay();
          root.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
        }
      };
    })();
    w.SD2_FLY = fly;
    function show(i) {
      if (i === cur) { return; }
      cur = i;
      timers.forEach(clearTimeout); timers = [];
      pics.forEach(function (p, k) {
        p.classList.toggle("is-on", k === i);
        // a11y (14 Oct): the stacked pictures that are not on show keep their markers out of the
        // Tab order and away from screen readers (they were 37 invisible stops).
        if (k === i) { p.removeAttribute("inert"); p.removeAttribute("aria-hidden"); } else { p.setAttribute("inert", ""); p.setAttribute("aria-hidden", "true"); }
        p.classList.remove("has-open");
        qsa(".sd2_in_hs", p).forEach(function (h) { h.classList.remove("is-in", "is-open"); });
      });
      items.forEach(function (it, k) { it.classList.toggle("is-on", k === i); });
      chips.forEach(function (c, k) { c.classList.toggle("is-on", k === i); c.setAttribute("aria-selected", k === i ? "true" : "false"); });
      // the chip row follows the room (a swipe on the stage, an arrow, the list) without touching the page's scroll
      if (chips[i] && chipRow.scrollWidth > chipRow.clientWidth) {
        chipRow.scrollTo({ left: chips[i].offsetLeft - (chipRow.clientWidth - chips[i].offsetWidth) / 2, behavior: reduceMotion ? "auto" : "smooth" });
      }
      var pic = pics[i];
      if (caps.k) { caps.k.textContent = pic.getAttribute("data-k") || ""; }
      if (caps.t) { caps.t.textContent = pic.getAttribute("data-t") || ""; }
      if (caps.i) { caps.i.textContent = pic.getAttribute("data-i") || ""; }
      prog.style.width = ((i + 1) / pics.length * 100) + "%";
      var v = qs("video", pic);
      if (v) { if (fly) { fly.enter(); } else { attachVideo(v, false); var pp = v.play(); if (pp && pp.catch) { pp.catch(function () {}); } } }
      if (video && !v) { if (fly) { fly.leave(); } else { video.pause(); } }
      if (!v) { drawMarkers(pic, 700); }
    }
    on(stage, "click", function (e) {
      if (e.target.closest && e.target.closest(".sd2_in_hs")) { return; }
      qsa(".sd2_in_hs.is-open", root).forEach(function (x) { x.classList.remove("is-open"); });
      qsa(".sd2_in_pic.has-open", root).forEach(function (x) { x.classList.remove("has-open"); });
    });
    // swipe (phones): a horizontal flick changes the room, a vertical one is the page's
    var sx = null, sy = null;
    on(stage, "touchstart", function (e) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
    on(stage, "touchend", function (e) {
      if (sx === null) { return; }
      var dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = sy = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { if (fly && fly.active()) { fly.step(dx < 0 ? 1 : -1); } else { show((cur + (dx < 0 ? 1 : -1) + pics.length) % pics.length); } }
    }, { passive: true });
    applyFocus();
    on(w, "resize", function () { applyFocus(); if (cur >= 0) { fit(pics[cur]); clampLabels(pics[cur]); uncrowd(pics[cur]); } });
    // on phones the stage is usually off screen when a room is picked from the chips, so the
    // markers draw again when it comes into view
    if ("IntersectionObserver" in w) {
      new IntersectionObserver(function (es) {
        es.forEach(function (e) {
          if (!e.isIntersecting || cur < 0) { return; }
          var pic = pics[cur]; if (qs("video", pic)) { return; }
          if (qsa(".sd2_in_hs.is-in", pic).length) { return; }
          drawMarkers(pic, 300);
        });
      }, { threshold: 0.5 }).observe(stage);
    }
    // parallax on the stage (the same treatment as the bands and the gallery)
    if (!reduceMotion) {
      var raf = null;
      var paint = function () {
        raf = null;
        var r = stage.getBoundingClientRect(), vh = w.innerHeight;
        if (r.bottom < 0 || r.top > vh) { return; }
        var p = (r.top + r.height / 2 - vh / 2) / vh;
        wrap.style.transform = "translate3d(0," + (-p * r.height * 0.08).toFixed(1) + "px,0)";
      };
      on(w, "scroll", function () { if (!raf) { raf = w.requestAnimationFrame(paint); } }, { passive: true });
      paint();
    }
    // the flythrough opens the section when it is wired up; otherwise the first still
    show(fly ? pics.indexOf(qsa("[data-sd2-in-pic=video]", root)[0]) : 1);
  })();

  /* ----------------------------------------------------------- 6b. full-width bands
     The picture is position:fixed and the section clips it (clip-path in the page head), so
     the render stays put while the page scrolls over it. A transformed ancestor would pin the
     picture to that ancestor instead, so the band checks its ancestry and falls back to a
     plain absolute picture (parallaxed) if it finds one. */
  (function bands() {
    var bands = qsa("[data-sd2-band]");
    if (!bands.length) { return; }
    bands.forEach(function (b) {
      var img = qs("img", b), f = img && img.getAttribute("data-focus");
      if (img && f) { img.style.objectPosition = f; }
      // The render is 16:9 but the band is tall on phones, so object-fit: cover scales it by HEIGHT:
      // Webflow's sizes="100vw" makes the browser pick the 1080 variant and upscale it ~1.6× (soft).
      // Ask for a wider candidate on narrow screens (2 Oct, Daniel's phone screenshot).
      if (img && img.srcset) { img.sizes = "(max-width: 767px) 230vw, (max-width: 991px) 150vw, 100vw"; }
      var el = b.parentElement, broken = false;
      while (el && el !== d.body) {
        var cs = w.getComputedStyle(el);
        if (cs.transform !== "none" || cs.filter !== "none" || cs.perspective !== "none" || (cs.willChange && /transform|filter/.test(cs.willChange))) { broken = true; break; }
        el = el.parentElement;
      }
      if (broken) { b.classList.add("is-static"); log("band: fixed disabled, transformed ancestor"); }
    });
    /* Frosted glass (30 Sep): each band enters behind frosted glass that clears from the
       bottom up as it rises to the middle of the screen, the way a steamed pane clears. */
    if (reduceMotion) { return; }
    var panes = bands.map(function (b) {
      var g = d.createElement("div");
      g.className = "sd2_band_glass";
      g.setAttribute("aria-hidden", "true");
      b.insertBefore(g, qs(".sd2_band_cap", b) || null);
      return g;
    });
    var raf = null;
    function clear() {
      raf = null;
      var vh = w.innerHeight;
      bands.forEach(function (b, i) {
        var r = b.getBoundingClientRect();
        if (r.bottom < -50 || r.top > vh + 50) { return; }
        // 0 while the band's top is at the bottom of the screen, 1 once its centre reaches the middle
        var p = Math.max(0, Math.min(1, (vh - r.top) / (vh / 2 + r.height / 2)));
        var a = (100 - 150 * p);
        panes[i].style.setProperty("--bg-a", a.toFixed(1) + "%");
        panes[i].style.setProperty("--bg-b", (a + 30).toFixed(1) + "%");
      });
    }
    on(w, "scroll", function () { if (!raf) { raf = w.requestAnimationFrame(clear); } }, { passive: true });
    on(w, "resize", clear);
    clear();
  })();

  /* A set of picture boxes that open in the shared lightbox (window.SD2_LB, built in 6d) as
     one group. Used by the gallery and by the section 06 neighbourhood photos. */
  function zoomGroup(boxes, label) {
    boxes = boxes.filter(function (b) { var im = qs("img", b); return im && im.getAttribute("src"); });
    if (!boxes.length) { return; }
    var set = boxes.map(function (b) { var im = qs("img", b); return { src: im.getAttribute("src"), alt: im.getAttribute("alt") || "" }; });
    boxes.forEach(function (b, k) {
      b.setAttribute("data-sd2-zoom", "");
      b.setAttribute("role", "button");
      b.setAttribute("tabindex", "0");
      b.setAttribute("aria-label", "Enlarge" + (set[k].alt ? ": " + set[k].alt : " picture " + (k + 1)));
      var open = function (e) { if (e) { e.preventDefault(); } if (w.SD2_LB) { w.SD2_LB(set, k, b, label); } };
      on(b, "click", open);
      on(b, "keydown", function (e) { if (e.key === "Enter" || e.key === " ") { open(e); } });
    });
  }
  (function locPhotos() {
    zoomGroup(qsa(".sd2_loc_photos .sd2_loc_photo").filter(function (b) { return !qs("video", b); }), "Neighbourhood");
  })();

  /* ----------------------------------------------------------- 6c. gallery: drag + parallax */
  (function gallery() {
    var track = qs(".sd2_gallery_track");
    if (!track) { return; }
    var imgs = qsa(".sd2_gallery_item img", track);
    // drag to scroll with a mouse (touch already scrolls natively)
    var down = false, moved = false, x0 = 0, s0 = 0;
    on(track, "pointerdown", function (e) {
      moved = false;
      if (e.pointerType !== "mouse" || e.button !== 0) { return; }
      down = true; x0 = e.clientX; s0 = track.scrollLeft;
    });
    on(w, "pointermove", function (e) {
      if (!down) { return; }
      var dx = e.clientX - x0;
      if (!moved && Math.abs(dx) > 4) { moved = true; track.classList.add("is-dragging"); }
      if (moved) { track.scrollLeft = s0 - dx; e.preventDefault(); }
    });
    var up = function () { if (!down) { return; } down = false; setTimeout(function () { track.classList.remove("is-dragging"); }, 40); };
    on(w, "pointerup", up); on(w, "pointercancel", up);
    // A mouse-down on an <img> starts the browser's own image drag, which cancels the pointer
    // and killed the scroll-drag wherever the cursor was over a picture (i.e. almost everywhere).
    on(track, "dragstart", function (e) { e.preventDefault(); });
    on(track, "click", function (e) { if (moved) { e.preventDefault(); e.stopPropagation(); } }, true);
    // A click that was not a drag opens the picture in the shared lightbox (one group).
    zoomGroup(qsa(".sd2_gallery_item", track), "Gallery");
    if (reduceMotion || !imgs.length) { return; }
    var raf = null;
    var paint = function () {
      raf = null;
      var r = track.getBoundingClientRect(), vh = w.innerHeight;
      if (r.bottom < 0 || r.top > vh) { return; }
      var p = (r.top + r.height / 2 - vh / 2) / vh, y = (-p * 18).toFixed(1);
      imgs.forEach(function (im) { im.style.transform = "translate3d(0," + y + "px,0) scale(1.08)"; });
    };
    on(w, "scroll", function () { if (!raf) { raf = w.requestAnimationFrame(paint); } }, { passive: true });
    paint();
  })();

  /* ----------------------------------------------------------- 6d. type cards: plan toggle + 3D render gallery / lightbox */
  (function typeMedia() {
    qsa(".sd2_type_view").forEach(function (view) {
      if (!qs("[data-plan=first]", view)) { return; }
      var tabs = d.createElement("div"); tabs.className = "sd2_plan_tabs";
      [["ground", "Ground"], ["first", "First floor"]].forEach(function (t) {
        var b = d.createElement("button"); b.type = "button"; b.className = "sd2_plan_tab" + (t[0] === "ground" ? " is-on" : ""); b.textContent = t[1];
        on(b, "click", function () {
          view.classList.toggle("is-first", t[0] === "first");
          qsa(".sd2_plan_tab", tabs).forEach(function (x) { x.classList.toggle("is-on", x === b); });
        });
        tabs.appendChild(b);
      });
      view.appendChild(tabs);
      // clicking a plan opens both floors in the page's own lightbox (Webflow's would show one)
      on(view, "click", function (e) {
        var a = e.target.closest && e.target.closest(".w-lightbox"); if (!a) { return; }
        e.preventDefault(); e.stopPropagation();
        var set = [], idx = 0;
        [["ground", "Ground floor"], ["first", "First floor"]].forEach(function (t, k) {
          var im = qs("[data-plan=" + t[0] + "] img", view); if (!im || !im.getAttribute("src")) { return; }
          if (a.getAttribute("data-plan") === t[0]) { idx = set.length; }
          set.push({ src: im.currentSrc || im.getAttribute("src"), alt: im.getAttribute("alt") || t[1] });
        });
        if (set.length) { lbOpen(set, idx, a); }
      }, true);
    });
    // 3D renders: one slider per card (scroll-snap, swipe, mouse drag, dots, arrows); a tap
    // opens the same set in a full-screen lightbox. Both cards share one lightbox element.
    var lb = null, lbImg, lbCount, lbSet = [], lbCur = 0, lbReturn = null;
    function lbBuild() {
      lb = d.createElement("div"); lb.className = "sd2_lb"; lb.setAttribute("role", "dialog"); lb.setAttribute("aria-modal", "true"); lb.setAttribute("aria-label", "3D renders");
      lb.innerHTML = '<div class="sd2_lb_backdrop"></div><figure class="sd2_lb_fig"><img class="sd2_lb_img" alt=""></figure>' +
        '<button type="button" class="sd2_lb_btn is-close" aria-label="Close">×</button>' +
        '<button type="button" class="sd2_lb_btn is-prev" aria-label="Previous">‹</button>' +
        '<button type="button" class="sd2_lb_btn is-next" aria-label="Next">›</button>' +
        '<div class="sd2_lb_count"></div>';
      d.body.appendChild(lb);
      lbImg = qs(".sd2_lb_img", lb); lbCount = qs(".sd2_lb_count", lb);
      on(qs(".sd2_lb_backdrop", lb), "click", lbClose);
      on(qs(".is-close", lb), "click", lbClose);
      on(qs(".is-prev", lb), "click", function () { lbGo(lbCur - 1); });
      on(qs(".is-next", lb), "click", function () { lbGo(lbCur + 1); });
      on(d, "keydown", function (e) {
        if (!lb.classList.contains("is-open")) { return; }
        if (e.key === "Escape") { lbClose(); } else if (e.key === "ArrowLeft") { lbGo(lbCur - 1); } else if (e.key === "ArrowRight") { lbGo(lbCur + 1); }
      });
      var sx = null, sy = null;
      on(lb, "touchstart", function (e) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
      on(lb, "touchend", function (e) {
        if (sx === null) { return; }
        var dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = sy = null;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { lbGo(lbCur + (dx < 0 ? 1 : -1)); }
      }, { passive: true });
    }
    function lbGo(k) {
      lbCur = ((k % lbSet.length) + lbSet.length) % lbSet.length;
      var it = lbSet[lbCur];
      lbImg.classList.remove("is-in");
      lbImg.src = it.src; lbImg.alt = it.alt;
      w.requestAnimationFrame(function () { lbImg.classList.add("is-in"); });
      lbCount.textContent = (lbCur + 1) + " / " + lbSet.length;
      lb.classList.toggle("is-single", lbSet.length < 2);
    }
    function lbOpen(set, k, from, label) {
      if (!lb) { lbBuild(); }
      lb.setAttribute("aria-label", label || "3D renders");
      lbSet = set; lbReturn = from || null;
      lbGo(k);
      lb.classList.add("is-open"); d.documentElement.classList.add("sd2-lb-open");
      qs(".is-close", lb).focus({ preventScroll: true });
    }
    w.SD2_LB = function (set, k, from, label) { lbOpen(set, k || 0, from, label); };
    function lbClose() {
      lb.classList.remove("is-open"); d.documentElement.classList.remove("sd2-lb-open");
      if (lbReturn && lbReturn.focus) { lbReturn.focus({ preventScroll: true }); }
    }
    qsa("[data-sd2-gal]").forEach(function (gal) {
      var track = qs(".sd2_type_gal_track", gal); if (!track) { return; }
      var items = qsa(".sd2_type_gal_item", track).filter(function (it) { var im = qs("img", it); return im && im.getAttribute("src"); });
      // slides without a picture (an empty CMS field) leave the track
      qsa(".sd2_type_gal_item", track).forEach(function (it) { if (items.indexOf(it) < 0) { it.parentNode.removeChild(it); } });
      if (!items.length) { gal.style.display = "none"; return; }
      var set = items.map(function (it) { var im = qs("img", it); return { src: im.currentSrc || im.getAttribute("src"), alt: im.getAttribute("alt") || "" }; });
      var cur = 0, dots = [];
      var dotRow = d.createElement("div"); dotRow.className = "sd2_type_gal_dots";
      items.forEach(function (it, k) {
        var b = d.createElement("button"); b.type = "button"; b.className = "sd2_type_gal_dot" + (k ? "" : " is-on"); b.setAttribute("aria-label", "Render " + (k + 1));
        on(b, "click", function () { go(k); });
        dotRow.appendChild(b); dots.push(b);
        it.setAttribute("role", "button"); it.setAttribute("tabindex", "0"); it.setAttribute("aria-label", "Open render " + (k + 1) + " full screen");
        on(it, "keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); lbOpen(set, k, it); } });
      });
      gal.appendChild(dotRow);
      ["prev", "next"].forEach(function (k) {
        var b = d.createElement("button"); b.type = "button"; b.className = "sd2_type_gal_nav is-" + k;
        b.setAttribute("aria-label", k === "prev" ? "Previous render" : "Next render"); b.textContent = k === "prev" ? "‹" : "›";
        on(b, "click", function () { go((cur + (k === "prev" ? -1 : 1) + items.length) % items.length); });
        gal.appendChild(b);
      });
      var hint = d.createElement("div"); hint.className = "sd2_type_gal_hint"; hint.textContent = "Tap to enlarge"; gal.appendChild(hint);
      if (items.length < 2) { gal.classList.add("is-single"); }
      function mark(k) { cur = k; dots.forEach(function (b, n) { b.classList.toggle("is-on", n === k); }); }
      function go(k) { mark(k); track.scrollTo({ left: items[k].offsetLeft - track.offsetLeft, behavior: reduceMotion ? "auto" : "smooth" }); }
      var raf = null;
      on(track, "scroll", function () {
        if (raf) { return; }
        raf = w.requestAnimationFrame(function () { raf = null; mark(Math.max(0, Math.min(items.length - 1, Math.round(track.scrollLeft / track.clientWidth)))); });
      }, { passive: true });
      // mouse drag scrolls; a drag never counts as a tap
      var down = false, moved = false, x0 = 0, s0 = 0;
      on(track, "pointerdown", function (e) {
        if (e.pointerType !== "mouse" || e.button !== 0) { return; }
        down = true; moved = false; x0 = e.clientX; s0 = track.scrollLeft; track.classList.add("is-down");
      });
      on(w, "pointermove", function (e) {
        if (!down) { return; }
        var dx = e.clientX - x0;
        if (!moved && Math.abs(dx) > 4) { moved = true; track.classList.add("is-dragging"); track.style.scrollSnapType = "none"; }
        if (moved) { track.scrollLeft = s0 - dx; e.preventDefault(); }
      });
      var up = function () {
        if (!down) { return; } down = false; track.classList.remove("is-down");
        if (moved) { track.style.scrollSnapType = ""; go(Math.max(0, Math.min(items.length - 1, Math.round(track.scrollLeft / track.clientWidth)))); }
        setTimeout(function () { track.classList.remove("is-dragging"); }, 40);
      };
      on(w, "pointerup", up); on(w, "pointercancel", up);
      on(track, "click", function (e) {
        if (moved) { e.preventDefault(); e.stopPropagation(); return; }
        var it = e.target.closest && e.target.closest(".sd2_type_gal_item"); if (!it) { return; }
        lbOpen(set, items.indexOf(it), it);
      });
      // a gentle auto-advance until touched, only while on screen
      var auto = null;
      var start = function () { if (reduceMotion || auto || gal.classList.contains("is-touched")) { return; } auto = setInterval(function () { go((cur + 1) % items.length); }, 2600); };
      var stop = function () { clearInterval(auto); auto = null; };
      on(gal, "pointerdown", function () { gal.classList.add("is-touched"); stop(); });
      on(gal, "touchstart", function () { gal.classList.add("is-touched"); stop(); }, { passive: true });
      if ("IntersectionObserver" in w) {
        new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { start(); } else { stop(); } }); }, { threshold: 0.4 }).observe(gal);
      }
    });
  })();

  /* ----------------------------------------------------------- 7. lighting toggle */
  (function lighting() {
    var ORDER = ["day", "sunset", "night"];
    qsa("[data-lighting]").forEach(function (root) {
      var imgs = {}, tabs = {};
      qsa(".sd2_light_img", root).forEach(function (el, i) { imgs[el.getAttribute("data-state") || ORDER[i]] = el; });
      qsa(".sd2_light_tab", root).forEach(function (el, i) { tabs[el.getAttribute("data-target") || ORDER[i]] = el; });
      if (!imgs.day || !tabs.day) { return; }
      var dwell = parseInt(root.getAttribute("data-dwell") || "4200", 10);
      var cur = 0, autoTimer = null, idleTimer = null, auto = false, visible = false;
      root.style.setProperty("--lt-dwell", dwell + "ms");
      function paint(i) {
        ORDER.forEach(function (k, n) {
          if (imgs[k]) { imgs[k].classList.toggle("is-on", n === i); }
          if (tabs[k]) { tabs[k].classList.toggle("is-active", n === i); tabs[k].setAttribute("aria-selected", n === i ? "true" : "false"); }
        });
        cur = i;
      }
      // Every change is a single cross-fade straight to the target, including the wrap from
      // night back to day. An earlier version stepped through the intermediate phase, which
      // made the loop stall on sunset on its way round and ignored a direct click on Day.
      function goto_(target) {
        if (target === cur) { return; }
        paint(target);
      }
      function restartProgress() {
        var bar = qs(".sd2_light_tab.is-active .sd2_light_tab_progress", root);
        if (!bar) { return; }
        bar.style.animation = "none"; void bar.offsetWidth; bar.style.animation = "";
      }
      function tick() { goto_((cur + 1) % ORDER.length); restartProgress(); }
      function startAuto() {
        if (auto || reduceMotion || !visible) { return; }
        auto = true; root.classList.add("is-auto"); restartProgress();
        autoTimer = setInterval(tick, dwell);
      }
      function stopAuto() { auto = false; root.classList.remove("is-auto"); clearInterval(autoTimer); }
      function userTook() { stopAuto(); clearTimeout(idleTimer); idleTimer = setTimeout(startAuto, 12000); }
      ORDER.forEach(function (k, i) {
        on(tabs[k], "click", function (e) { e.preventDefault(); userTook(); goto_(i); });
      });
      // Pause only over the TAB ROW, which means the visitor is about to pick a time of day.
      // Hovering the picture itself must not stop the drift: on desktop the cursor sits over
      // this section the whole time it is on screen, which used to stop autoplay dead.
      var tabRow = qs(".sd2_light_tabs", root) || root;
      on(tabRow, "pointerenter", function () { if (auto) { stopAuto(); clearTimeout(idleTimer); } });
      on(tabRow, "pointerleave", function () { clearTimeout(idleTimer); idleTimer = setTimeout(startAuto, 1200); });
      if ("IntersectionObserver" in w) {
        new IntersectionObserver(function (es) { visible = es[0].isIntersecting; if (visible) { startAuto(); } else { stopAuto(); } }, { threshold: 0.35 }).observe(root);
      } else { visible = true; startAuto(); }
      on(d, "visibilitychange", function () { if (d.hidden) { stopAuto(); } else { startAuto(); } });
    });
  })();

  /* ----------------------------------------------------------- 8. the catalogue: read units + types off the page */
  var TYPES = {};   // slug -> {slug, letter, name, desc, baths, parking, el}
  var UNITS = [];   // [{slug, no, n, typeSlug, price, status, ...}]

  function letterOf(name) {
    var m = /(?:type\s*)?([A-Z])\s*$/i.exec(String(name || "").trim());
    return m ? m[1].toUpperCase() : "";
  }

  function readTypes() {
    qsa("[data-sd2-types] .sd2_type").forEach(function (el) {
      var slug = el.getAttribute("data-type-slug") || "";
      var name = text(qs(".sd2_type_name", el));
      var t = { slug: slug, el: el, name: name, letter: letterOf(name) || letterOf(slug),
                desc: text(qs("[data-type-field=description]", el)),
                baths: text(qs("[data-type-field=bathrooms]", el)),
                parking: text(qs("[data-type-field=parking]", el)),
                vr: el.getAttribute("data-vr") || "" };
      TYPES[slug] = t;
      var nameEl = qs(".sd2_type_name", el);
      if (nameEl && t.letter) { nameEl.textContent = "Type " + t.letter; }
    });
  }

  /* Reserved / Sold come from the CMS Switch fields through conditional visibility on the
     [data-flag] tags. Webflow has two ways of rendering a condition that is false: older
     output keeps the element and adds .w-condition-invisible, current output leaves the
     element out of the HTML altogether. Both read as "hidden" through isHidden().

     The guard below is for the state where the condition is not bound at all: every item
     then renders BOTH tags, and without it every unit would read as Sold. So the flags are
     treated as carrying signal unless every single item shows reserved AND sold at once,
     which is not a state real data can produce. Do not go back to looking for
     .w-condition-invisible — an omitted element leaves no class to find. */
  var VIS_BOUND = null;
  function visBound() {
    if (VIS_BOUND === null) {
      var items = qsa("[data-sd2-map] .sd2_map_item");
      VIS_BOUND = items.length > 0 && !items.every(function (it) {
        return !isHidden(qs("[data-flag=reserved]", it)) && !isHidden(qs("[data-flag=sold]", it));
      });
    }
    return VIS_BOUND;
  }
  function statusOf(item) {
    if (item.getAttribute("data-sold") === "true") { return "Sold"; }
    if (item.getAttribute("data-reserved") === "true") { return "Reserved"; }
    if (!visBound()) { return "Available"; }
    if (!isHidden(qs("[data-flag=sold]", item))) { return "Sold"; }
    if (!isHidden(qs("[data-flag=reserved]", item))) { return "Reserved"; }
    return "Available";
  }

  function readUnits() {
    qsa("[data-sd2-map] .sd2_map_item").forEach(function (item) {
      var slug = item.getAttribute("data-unit") || "";
      if (!slug) { return; }
      var typeSlug = item.getAttribute("data-type") || "";
      var type = TYPES[typeSlug];
      if (!type) {
        // Fall back to matching by letter when the reference slug is absent.
        var l = letterOf(typeSlug);
        Object.keys(TYPES).forEach(function (k) { if (TYPES[k].letter === l) { type = TYPES[k]; } });
      }
      var no = text(qs(".sd2_pin_no", item)) || item.getAttribute("data-no") || "";
      if (XP) {   // never read, and never leave in the DOM, a per-home figure the CMS may still be binding
        ["data-price", "data-price-text", "data-levy", "data-rates"].forEach(function (a) { item.removeAttribute(a); });
      }
      UNITS.push({
        slug: slug, no: no, n: String(parseInt(no, 10) || no),
        name: item.getAttribute("data-name") || "",
        typeSlug: type ? type.slug : typeSlug, letter: type ? type.letter : letterOf(typeSlug),
        price: XP ? 0 : num(item.getAttribute("data-price")),
        priceText: XP ? "" : item.getAttribute("data-price-text") || "",
        // Investment figures (module 19): gross yield % (CMS "Gross Yield %", text like "8.24"),
        // monthly levy and rates. Absent attributes read as 0 and the module falls back.
        yld: num(item.getAttribute("data-yield")),
        levy: XP ? 0 : num(item.getAttribute("data-levy")),
        rates: XP ? 0 : num(item.getAttribute("data-rates")),
        x: num(item.getAttribute("data-x")), y: num(item.getAttribute("data-y")),
        status: statusOf(item),
        map: item,
        pin: qs(".sd2_pin", item), overlay: qs(".sd2_map_overlay", item),
        strip: qs("[data-sd2-strip] .sd2_strip_item[data-unit=\"" + slug + "\"]"),
        detail: qs("[data-sd2-details] .sd2_detail[data-unit=\"" + slug + "\"]")
      });
    });
    UNITS.sort(function (a, b) { return (parseInt(a.no, 10) || 0) - (parseInt(b.no, 10) || 0); });
  }

  /* ----------------------------------------------------------- 9. availability selector */
  var SEL = { filter: "all", selected: null, hover: null };

  function unitBy(slug) { for (var i = 0; i < UNITS.length; i++) { if (UNITS[i].slug === slug) { return UNITS[i]; } } return null; }

  /* ---- prices from Xano (switch: data-sd2-prices="xano"; see the note under money()) ---- */
  function xpJson(r) {
    return r.text().then(function (t) {
      var j = null;
      try { j = JSON.parse(t); } catch (e) {}
      if (!r.ok) { var err = new Error((j && (j.message || j.error)) || ("HTTP " + r.status)); err.status = r.status; throw err; }
      return j;
    });
  }

  /* Where Memberstack keeps the member token: _ms-mid in localStorage, a cookie or sessionStorage,
     sometimes as a JSON-quoted string. Same reading as heartland-reserve.js (copied, not imported). */
  function xpUnquote(v) {
    var t = String(v === null || v === undefined ? "" : v).trim();
    if (t.length > 1 && t.charAt(0) === '"' && t.charAt(t.length - 1) === '"') { t = t.slice(1, -1); }
    return t;
  }
  function xpFromStore(which) { try { var st = w[which]; return st ? xpUnquote(st.getItem("_ms-mid")) : ""; } catch (e) { return ""; } }
  function xpFromCookie() {
    var parts = String(d.cookie || "").split(";");
    for (var i = 0; i < parts.length; i++) {
      var c = parts[i].trim();
      if (c.indexOf("_ms-mid=") === 0) { try { return xpUnquote(decodeURIComponent(c.slice(8))); } catch (e) { return ""; } }
    }
    return "";
  }
  function xpMemberToken() { return xpFromStore("localStorage") || xpFromCookie() || xpFromStore("sessionStorage"); }

  /* Everything that shows a per-home figure, repainted from UNITS. */
  function xpRepaint() {
    paintCounts();
    positionPins();
    paintSelection();   // ends in paintSelected(): detail card, sticky bar, Unit ID, then sd2:selected (calculator, invest)
    try { d.dispatchEvent(new CustomEvent("sd2:catalogue", { detail: { prices: true } })); } catch (e) {}   // calculator price stops, finance, invest chips, wl from-price
    gateScrub();
  }

  /* Blank every gated slot that still carries rand text for someone who is not a member: the
     Designer's placeholders, the CMS bindings while they last, or figures of a member who has
     just signed out. Only text that reads as a rand figure is touched, so "Sold", "Type A", the
     "·" separators and the pre-launch countdown stay. The data-sd2-price attributes are not touched:
     they are what the head CSS turns into "Sign up to see pricing" / the dash. */
  function gateScrub() {
    if (!XP || MP.ok) { return; }
    var clr = function (el) { if (el && RAND_RE.test(el.textContent || "")) { el.textContent = ""; } };
    qsa("[data-sd2-fin]").forEach(function (el) {
      if (/^(home|rate|years|dep-pct)$/.test(el.getAttribute("data-sd2-fin") || "")) { return; }
      clr(el);
    });
    qsa(".sd2_fin_val, .sd2_fin_note, .sd2_calc_row_val, .sd2_calc_big, .sd2_calc_field_val, .sd2_calc_sub_item, .sd2_kv_val, .sd2_price, .sd2_strip_sub, .sd2_bar_price, [data-sd2-selected=price], [data-sd2-detail=price], [data-sd2-detail=levies], [data-sd2-detail=rates], [data-inv], [data-inv-fin]")
      .forEach(function (el) { if (!el.children.length) { clr(el); } });
    qsa("input[data-calc=price]").forEach(function (inp) { inp.removeAttribute("aria-valuetext"); });
    qsa("[data-sd2-bar] [data-sd2-from]").forEach(function (el) { if (!fromPrice()) { el.removeAttribute("data-sd2-from"); } });
  }

  /* A from-price on the page. Until Xano has answered, the page's own HTML (written at build) stands:
     painting a fallback over it flashed "On consultation" on every load. */
  function paintFrom(el, m, none) {
    if (m && isFinite(m)) { el.textContent = money(m); }
    else if (!XP || FROM.known) { el.textContent = none; }
  }

  /* Public: development and per-type from-prices. Failure leaves the page's own HTML as it is. */
  function xpInventory() {
    if (!XP || !w.fetch) { return; }
    w.fetch(XANO + "/public/inventory?property=" + XP_PROPERTY)
      .then(xpJson)
      .then(function (j) {
        if (!j) { return; }
        var cents = function (o) { return o && o.price_from_basis === "available" && o.price_from_cents > 0 ? Math.round(o.price_from_cents / 100) : 0; };
        FROM.known = true;
        FROM.dev = cents(j);
        FROM.byLetter = {};
        (j.types || []).forEach(function (t) {
          var l = letterOf(t.code) || letterOf(t.name);
          if (l) { FROM.byLetter[l] = cents(t); }
        });
        log("inventory", FROM);
        if (BOOTED) {
          paintCounts();
          paintSelected();
          try { d.dispatchEvent(new CustomEvent("sd2:catalogue", { detail: { prices: true } })); } catch (e) {}
          gateScrub();
        }
      })
      .catch(function (e) { log("inventory failed", e && e.message); });
  }

  /* Members only: Memberstack token -> Xano token -> per-home figures, merged into UNITS by slug. */
  function xpMemberLoad(tries, again) {
    var ms = xpMemberToken();
    if (!ms) {   // the token can land a beat after the member object does
      if (tries < 6) { setTimeout(function () { xpMemberLoad(tries + 1); }, 400); } else { MP.busy = false; log("member prices: no Memberstack token"); }
      return;
    }
    var xtok = MP.tok ? Promise.resolve(MP.tok) : w.fetch(XANO + "/auth/memberstack", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: ms })
    }).then(xpJson).then(function (a) {
      var t = a && (a.authToken || a.token || a.auth_token);
      if (!t) { throw new Error("no token in the auth response"); }
      MP.tok = t;
      return t;
    });
    xtok.then(function (t) {
      return w.fetch(XANO + "/member/prices?property=" + XP_PROPERTY, { headers: { Authorization: "Bearer " + t } }).then(xpJson);
    }).then(function (j) {
      var got = 0;
      ((j && j.units) || []).forEach(function (r) {
        var u = unitBy(r.slug);
        if (!u) { return; }
        u.price = r.price_cents > 0 ? r.price_cents / 100 : 0;
        u.levy = r.levy_monthly_cents > 0 ? r.levy_monthly_cents / 100 : 0;
        u.rates = r.rates_monthly_cents > 0 ? r.rates_monthly_cents / 100 : 0;
        if (u.price) { got++; }
      });
      MP.busy = false;
      if (!got) { log("member prices: none returned"); xpFailed(); return; }
      if (!d.documentElement.classList.contains("sd2-member")) { xpLock(); return; }   // signed out while it loaded
      MP.ok = true;
      xpRepaint();
    }).catch(function (e) {
      if (e && e.status === 401 && MP.tok && !again) { MP.tok = ""; xpMemberLoad(0, true); return; }   // stale Xano token: exchange once more
      MP.tok = "";
      MP.busy = false;
      log("member prices failed" + (e && e.status === 403 ? " (not on plan)" : ""), e && e.message);
      xpFailed();
    });
  }
  /* A member whose figures did not load would otherwise see empty price slots with no prompt (the
     head CSS draws "Sign up to see pricing" only for non-members). Say what happened instead. */
  function xpFailed() {
    if (!d.documentElement.classList.contains("sd2-member")) { return; }
    qsa("[data-sd2-detail=price], [data-sd2-selected=price]").forEach(function (el) {
      if (!el.textContent) { el.textContent = "Refresh to see pricing"; }
    });
  }
  /* Module 15 calls this from setMember with whether the visitor is on the Sanford plan. */
  function xpMember(onPlan) {
    if (!XP || !w.fetch) { return; }
    if (!onPlan) { if (MP.ok || MP.tok) { xpLock(); } return; }
    if (MP.ok || MP.busy) { return; }
    MP.busy = true;
    xpMemberLoad(0);
  }
  /* Signed out (or off the plan): forget every per-home figure and go back to the gated page. */
  function xpLock() {
    MP.ok = false; MP.tok = ""; MP.busy = false;
    UNITS.forEach(function (u) { u.price = 0; u.levy = 0; u.rates = 0; });
    xpRepaint();
  }

  function paintCounts() {
    var avail = UNITS.filter(function (u) { return u.status === "Available"; });
    var reserved = UNITS.filter(function (u) { return u.status === "Reserved"; }).length;
    var sold = UNITS.filter(function (u) { return u.status === "Sold"; }).length;
    var from = XP ? FROM.dev : (avail.length ? Math.min.apply(null, avail.map(function (u) { return u.price || Infinity; })) : 0);
    qsa("[data-sd2-count]").forEach(function (el) {
      var k = el.getAttribute("data-sd2-count");
      if (k === "available") { el.textContent = String(avail.length); }
      else if (k === "available-of") { el.textContent = avail.length + " of " + UNITS.length; }
      else if (k === "reserved") { el.textContent = String(reserved); }
      else if (k === "sold") { el.textContent = String(sold); }
      else if (k === "total") { el.textContent = String(UNITS.length); }
      else if (k === "from-price") { paintFrom(el, from, "On consultation"); }
    });
    // Type cards: "N homes · M available" and the from-price per type.
    Object.keys(TYPES).forEach(function (k) {
      var t = TYPES[k];
      var us = UNITS.filter(function (u) { return u.typeSlug === k; });
      var av = us.filter(function (u) { return u.status === "Available"; });
      var c = qs(".sd2_type_count", t.el);
      if (c) { c.textContent = us.length + (us.length === 1 ? " home" : " homes") + " · " + av.length + " available"; }
      var f = qs(".sd2_type_from_val", t.el);
      if (f) {
        var pool = av.length ? av : (PRE ? us : []);
        var m = XP ? (FROM.byLetter[t.letter] || 0) : (pool.length ? Math.min.apply(null, pool.map(function (u) { return u.price || Infinity; })) : 0);
        paintFrom(f, m, "on consultation");
      }
      var fb = qs(".sd2_filter[data-filter=\"" + k + "\"]");
      if (fb && t.desc && !fb.getAttribute("data-labelled")) {
        fb.setAttribute("data-labelled", "1");
        fb.textContent = "Type " + t.letter + " · " + t.desc.replace(/rooms?$/i, "").trim().toLowerCase().replace(/^(\d+)\s*bed$/, "$1 bed");
      }
    });
  }

  /* Floor plan PDFs (2 Oct): one presentation sheet per unit type. The URLs are page data, not bundle
     data: window.SD2_PLANS = {a: "...pdf", b: "...pdf"} is set in the page footer block. No entry, no link. */
  function planPdfLink(letter) {
    var k = String(letter || "").toLowerCase(), url = (w.SD2_PLANS || {})[k];
    if (!url) { return null; }
    var a = d.createElement("a"); a.className = "sd2_plan_dl"; a.href = url; a.target = "_blank"; a.rel = "noopener";
    a.setAttribute("data-plan-pdf", k);
    a.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2v8.5M4.5 7.5 8 11l3.5-3.5M2.5 13.5h11"/></svg><span></span>';
    a.lastChild.textContent = "Download Type " + k.toUpperCase() + " floor plans (PDF)";
    return a;
  }
  /* Type colours (1 Oct): Type A reads clay, Type B moss/sage, everywhere a home or a type appears.
     This only tags elements with data-sd2-tone="a|b"; the colours live in the page footer CSS.
     Status no longer uses those hues (Reserved is stone, Sold stays brick). */
  function tones() {
    function tone(el, l) { if (el && l) { el.setAttribute("data-sd2-tone", l.toLowerCase()); } }
    Object.keys(TYPES).forEach(function (k) {
      var t = TYPES[k];
      tone(t.el, t.letter);
      tone(qs(".sd2_filter[data-filter=\"" + k + "\"]"), t.letter);
      qsa('[data-type-slug="' + k + '"]').forEach(function (el) { tone(el, t.letter); });
    });
    UNITS.forEach(function (u) {
      tone(u.map, u.letter); tone(u.pin, u.letter); tone(u.overlay, u.letter); tone(u.detail, u.letter);
      if (u.strip) { tone(u.strip, u.letter); tone(qs(".sd2_strip_btn", u.strip), u.letter); }
    });
    // Legend: one swatch per type ahead of the status keys.
    var lg = qs("#sd2-select .sd2_legend");
    if (lg && !qs(".sd2_legend_item.is-type", lg)) {
      Object.keys(TYPES).map(function (k) { return TYPES[k]; })
        .sort(function (a, b) { return a.letter < b.letter ? 1 : -1; })
        .forEach(function (t) {
          var it = d.createElement("div"); it.className = "sd2_legend_item is-type";
          var dot = d.createElement("div"); dot.className = "sd2_legend_dot"; tone(dot, t.letter);
          var tx = d.createElement("div"); tx.className = "sd2_legend_text"; tx.textContent = "Type " + t.letter;
          it.appendChild(dot); it.appendChild(tx); lg.insertBefore(it, lg.firstChild);
        });
    }
  }

  /* On phones the masterplan is a drawing twice the width of its frame (.sd2_map_pan inside
     a square .sd2_map_frame), pannable on both axes. Open it in the middle of both rather
     than hard against a corner. */
  function centreMapPan() {
    var frame = qs("[data-sd2-map] .sd2_map_frame");
    if (!frame) { return; }
    var overX = frame.scrollWidth - frame.clientWidth;
    var overY = frame.scrollHeight - frame.clientHeight;
    // Centre on the homes, not the picture: the aerial has a lot of neighbourhood around them.
    var pts = UNITS.filter(function (u) { return u.x || u.y; });
    var cx = pts.length ? pts.reduce(function (a, u) { return a + u.x; }, 0) / pts.length / 100 : 0.5;
    var cy = pts.length ? pts.reduce(function (a, u) { return a + u.y; }, 0) / pts.length / 100 : 0.5;
    if (overX > 4) { frame.scrollLeft = Math.max(0, Math.min(overX, frame.scrollWidth * cx - frame.clientWidth / 2)); }
    if (overY > 4) { frame.scrollTop = Math.max(0, Math.min(overY, frame.scrollHeight * cy - frame.clientHeight / 2)); }
  }

  function positionPins() {
    UNITS.forEach(function (u) {
      if (!u.pin) { return; }
      // The CMS positions are plain percentages of the masterplan drawing, and the pins sit
      // in the same box as the drawing (.sd2_map_pan), so any zoom is a change of that box's
      // width and both move together. Nothing to correct for here.
      u.pin.style.left = u.x.toFixed(2) + "%";
      u.pin.style.top = u.y.toFixed(2) + "%";
      u.pin.classList.toggle("is-reserved", u.status === "Reserved");
      u.pin.classList.toggle("is-sold", u.status === "Sold");
      u.pin.setAttribute("aria-label", "Home " + u.n + ", " + u.status);
      if (u.strip) {
        var b = qs(".sd2_strip_btn", u.strip);
        if (b) {
          b.classList.toggle("is-reserved", u.status === "Reserved");
          b.classList.toggle("is-sold", u.status === "Sold");
          var sub = qs(".sd2_strip_sub", b);
          if (sub) { sub.textContent = u.status === "Available" ? (u.price && !PRE ? short(u.price) : "Type " + u.letter) : u.status; }
        }
      }
      if (u.detail) {
        qsa(".sd2_detail_flags [data-status]", u.detail).forEach(function (s) {
          var k = s.getAttribute("data-status");
          s.style.display = (k === u.status.toLowerCase()) ? "" : "none";
        });
        var ty = qs("[data-sd2-detail=type]", u.detail);
        if (ty) { ty.textContent = "Type " + u.letter + " · " + u.status; }
        var lead = qs("[data-sd2-detail=price-lead]", u.detail);
        if (lead) { lead.textContent = u.status === "Sold" ? "" : "Starting at"; }
        var price = qs("[data-sd2-detail=price]", u.detail);
        if (price && u.status === "Sold") { price.textContent = "Sold"; }
        else if (price && PRE) {
          // Pre-launch: the home's price reads as a "from" price, with a quiet line under it.
          price.textContent = u.price ? "From " + money(u.price) : "Priced at launch";
          price.setAttribute("data-sd2-price", "");
          var row = price.closest(".sd2_price_row") || price;
          if (!qs(".sd2_price_note", u.detail)) {
            var note = d.createElement("p");
            note.className = "sd2_price_note";
            note.textContent = "Actual pricing will be released at launch.";
            row.parentNode.insertBefore(note, row.nextSibling);
          }
        }
        if (price && XP && !PRE && u.status !== "Sold") { price.textContent = mny(u.price); }   // members only; empty until member prices arrive
        if (price && !PRE && GATED && u.status !== "Sold") { price.setAttribute("data-sd2-price", ""); }
        if (XP) {   // levies and rates: same rule, same dash for non-members as the other derived figures
          [["levies", u.levy], ["rates", u.rates]].forEach(function (kv) {
            var v = qs("[data-sd2-detail=" + kv[0] + "]", u.detail);
            if (!v) { return; }
            v.textContent = mnyc(kv[1]);
            if (GATED) { v.setAttribute("data-sd2-price", "derived"); }
          });
        }
        var cta = qs("[data-sd2-detail=cta]", u.detail);
        if (cta && !PRE) {
          cta.textContent = u.status === "Sold" ? "Sold, see other homes" : u.status === "Reserved" ? "Join the waiting list" : "Reserve home " + u.n;
          cta.setAttribute("href", u.status === "Sold" ? "#sd2-select" : "#sd2-reserve");
        }
        var tlink = qs("[data-sd2-detail=type-link]", u.detail);
        if (tlink) { tlink.textContent = "Type " + u.letter + " Details"; }
        // Floor plan PDF for this home's type (2 Oct): window.SD2_PLANS = {a: url, b: url} in the page footer.
        var acts = qs(".sd2_detail_actions", u.detail), pdl = planPdfLink(u.letter);
        if (acts && pdl && !qs("[data-plan-pdf]", acts)) { acts.appendChild(pdl); }
        // Bring type-level facts into the card (bedrooms / bathrooms / parking).
        var t = TYPES[u.typeSlug];
        if (t) {
          qsa("[data-type-fill]", u.detail).forEach(function (el) {
            var v = t[el.getAttribute("data-type-fill")];
            if (v) { el.textContent = v; }
          });
        }
      }
    });
  }

  function focusUnit() { return (SEL.hover && unitBy(SEL.hover)) || (SEL.selected && unitBy(SEL.selected)) || null; }

  function paintSelection() {
    var f = focusUnit();
    var activeType = SEL.filter !== "all" ? SEL.filter : (f ? f.typeSlug : "");
    UNITS.forEach(function (u) {
      var dim = SEL.filter !== "all" && u.typeSlug !== SEL.filter;
      var isSel = u.slug === SEL.selected, isHov = u.slug === SEL.hover;
      if (u.pin) {
        u.pin.classList.toggle("is-active", isSel);
        u.pin.classList.toggle("is-hover", isHov && !isSel);
        u.pin.classList.toggle("is-dim", dim);
      }
      // Footprint lights for the focused home, and for every home of the active type.
      if (u.overlay) { u.overlay.classList.toggle("is-on", isSel || isHov || (!!activeType && u.typeSlug === activeType && !f)); }
      if (u.strip) {
        var b = qs(".sd2_strip_btn", u.strip);
        if (b) { b.classList.toggle("is-active", isSel); b.classList.toggle("is-dim", dim); }
      }
      if (u.detail) { u.detail.classList.toggle("is-active", f ? u.slug === f.slug : false); }
    });
    qsa(".sd2_filter").forEach(function (b) { b.classList.toggle("is-active", (b.getAttribute("data-filter") || "all") === SEL.filter); });
    // Aerial masterplan: with any home lit, the rest of the picture greys back (CSS on .is-lit).
    var mapEl = qs("[data-sd2-map]");
    if (mapEl) { mapEl.classList.toggle("is-lit", UNITS.some(function (u) { return u.overlay && u.overlay.classList.contains("is-on"); })); }
    var hint = qs("[data-sd2-hint]");
    if (hint) {
      // "Hover" has no meaning on a touch screen — mobile never sets SEL.hover, so this used
      // to sit on the desktop copy forever. f already falls back to the tapped/selected home,
      // so using it (not SEL.hover) here lights the hint on mobile too, and the idle copy is
      // per-device since only desktop actually has a hover to invite.
      var touchDevice = w.matchMedia("(max-width: 767px)").matches;
      hint.textContent = f
        ? "Home " + f.n + " · " + f.status
        : (touchDevice ? "Tap a home to see it" : "Hover a home to see it");
    }
    paintSelected();
  }

  /* The selected home is echoed in four places: the detail card, the sticky bar,
     the enquiry summary and the hidden Unit ID field the reservation entry reads. */
  function paintSelected() {
    var u = SEL.selected && unitBy(SEL.selected);
    if (!u) { return; }
    var member = d.documentElement.classList.contains("sd2-member");
    qsa("[data-sd2-bar]").forEach(function (el) { if (u.letter) { el.setAttribute("data-sd2-tone", u.letter.toLowerCase()); } });
    qsa("[data-sd2-selected]").forEach(function (el) {
      var k = el.getAttribute("data-sd2-selected");
      var inBar = !!el.closest("[data-sd2-bar]");
      // Before launch the sticky bar carries the countdown for visitors; a waitlist member sees
      // the selected home there instead (with a "from" price), so it can be favourited.
      // Nothing else quotes a home's price or holds it; the waitlist module paints those.
      if (PRE && inBar && !member) { return; }
      if (PRE && inBar && k === "price") { el.textContent = u.price ? "From " + money(u.price) : ""; return; }
      if (PRE && !inBar && /^(price|cta|ref|note|home-type)$/.test(k)) { return; }
      if (k === "n") { el.textContent = u.n; }
      else if (k === "type") { el.textContent = "Type " + u.letter; }
      else if (k === "type-line") { el.textContent = "Type " + u.letter + (TYPES[u.typeSlug] && TYPES[u.typeSlug].desc ? " · " + TYPES[u.typeSlug].desc.toLowerCase() : ""); }
      else if (k === "price") { el.textContent = XP ? mny(u.price) : (u.price ? money(u.price) : (u.priceText || "On consultation")); }
      else if (k === "home-type") { el.textContent = "Home " + u.n + " · Type " + u.letter; }
      else if (k === "cta") { el.textContent = "Reserve home " + u.n; }
      else if (k === "ref") { el.textContent = "SH-" + (u.no.length < 2 ? "0" + u.no : u.no); }
      else if (k === "note") { el.textContent = "We hold home " + u.n + " for 7 days from receipt of the reservation fee."; }
    });
    if (GATED && !PRE) {
      qsa("[data-sd2-selected=price]").forEach(function (el) {
        el.setAttribute("data-sd2-price", "");
        if (el.closest("[data-sd2-bar]") && fromPrice()) { el.setAttribute("data-sd2-from", money(fromPrice())); }
      });
    }
    d.dispatchEvent(new CustomEvent("sd2:selected", { detail: u }));
    if (PRE) { return; }
    var hidden = qs("#reservation-form input[name=\"Unit ID\"]");
    if (hidden) { hidden.value = u.name || u.slug; }
    var submit = qs("#reservation-form input[type=submit], #reservation-form button[type=submit]");
    if (submit) {
      var label = "Reserve home " + u.n;
      if (submit.tagName === "INPUT") { submit.value = label; submit.setAttribute("data-wait", "Holding home " + u.n + "…"); }
      else { submit.textContent = label; }
    }
  }

  /* Aerial masterplan (30 Sep). Each home's overlay is a cut-out of that home from the same
     render (CMS "Unit Highlight (Alt)"), so the whole building answers to the pointer, not just
     its pin: the overlays are read once into a small hit grid, and pointer moves over the
     picture hover / click the home underneath. Needs CORS on the CDN (Webflow sends *); if a
     canvas read fails the pins still work exactly as before. */
  function hitShapes(map) {
    var pan = qs(".sd2_map_pan", map) || map;
    var GW = 320, GH = 0, grid = null, pending = 0;
    UNITS.forEach(function (u) {
      var src = u.overlay && (u.overlay.getAttribute("src") || "");
      if (!src) { return; }
      pending++;
      var im = new Image();
      im.crossOrigin = "anonymous";
      im.onload = function () {
        try {
          if (!GH) { GH = Math.max(1, Math.round(GW * im.naturalHeight / im.naturalWidth)); grid = new Uint8Array(GW * GH); }
          var c = d.createElement("canvas"); c.width = GW; c.height = GH;
          var cx = c.getContext("2d"); cx.drawImage(im, 0, 0, GW, GH);
          var a = cx.getImageData(0, 0, GW, GH).data, idx = UNITS.indexOf(u) + 1;
          for (var i = 0; i < GW * GH; i++) { if (a[i * 4 + 3] > 110) { grid[i] = idx; } }
        } catch (err) { log("hit grid", err); }
      };
      im.src = src;
    });
    if (!pending) { return; }
    function at(e) {
      if (!grid) { return null; }
      var r = pan.getBoundingClientRect();
      var gx = Math.floor((e.clientX - r.left) / r.width * GW), gy = Math.floor((e.clientY - r.top) / r.height * GH);
      if (gx < 0 || gy < 0 || gx >= GW || gy >= GH) { return null; }
      var k = grid[gy * GW + gx];
      return k ? UNITS[k - 1] : null;
    }
    on(pan, "mousemove", function (e) {
      if (e.target.closest && e.target.closest(".sd2_pin")) { return; }
      var u = at(e), slug = u ? u.slug : null;
      pan.style.cursor = u ? (u.status === "Available" ? "pointer" : "not-allowed") : "";
      if (slug !== SEL.hover) { SEL.hover = slug; paintSelection(); }
    });
    on(pan, "mouseleave", function () { pan.style.cursor = ""; if (SEL.hover) { SEL.hover = null; paintSelection(); } });
    on(pan, "click", function (e) {
      if (e.target.closest && e.target.closest(".sd2_pin")) { return; }
      var u = at(e);
      if (u) { pick(u.slug, true); }
    });
  }

  /* Home detail cards (30 Sep): the two plan slots show the home's type's rendered ground and
     first-floor plans (the same images as the type cards), and open both in the page lightbox.
     The CMS slots still bind the old 2D thumbnails; they are only a fallback now. */
  function detailPlans() {
    UNITS.forEach(function (u) {
      if (!u.detail) { return; }
      var card = qs('.sd2_type[data-type-slug="' + u.typeSlug + '"]');
      var slots = qsa(".sd2_detail_plan", u.detail);
      if (!card || !slots.length) { return; }
      var src = [["ground", "Ground floor"], ["first", "First floor"]].map(function (t) {
        var im = qs("[data-plan=" + t[0] + "] img", card);
        return im && im.getAttribute("src") ? { src: im.getAttribute("src"), alt: "Home " + u.n + ", " + t[1].toLowerCase() + " plan", label: t[1] } : null;
      }).filter(Boolean);
      if (!src.length) { return; }
      slots.forEach(function (slot, k) {
        var it = src[k], im = qs("img", slot);
        if (!it || !im) { slot.style.display = it ? "" : "none"; return; }
        im.removeAttribute("srcset"); im.removeAttribute("sizes");
        im.setAttribute("src", it.src); im.setAttribute("alt", it.alt); im.setAttribute("loading", "lazy");
        slot.setAttribute("data-label", it.label); slot.setAttribute("role", "button"); slot.setAttribute("tabindex", "0");
        slot.setAttribute("aria-label", "Open " + it.label.toLowerCase() + " plan full screen");
        var open = function (e) { if (e) { e.preventDefault(); } if (w.SD2_LB) { w.SD2_LB(src, k, slot); } };
        on(slot, "click", open);
        on(slot, "keydown", function (e) { if (e.key === "Enter" || e.key === " ") { open(e); } });
      });
    });
  }

  function pick(slug, fromUser) {
    var u = unitBy(slug);
    if (!u || u.status === "Sold" || u.status === "Reserved") { return; }
    SEL.selected = slug;
    paintSelection();
    // On a phone the masterplan fills the screen and the detail card is below the fold,
    // so a tap looks like it did nothing. Bring the card to the top after the paint.
    if (fromUser && u.detail && w.matchMedia("(max-width: 767px)").matches) {
      settleReveal(u.detail);
      requestAnimationFrame(function () { scrollToEl(u.detail); });
    }
    if (fromUser) { log("picked", slug); }
  }

  function bindSelector() {
    var map = qs("[data-sd2-map]");
    if (!map) { return; }
    UNITS.forEach(function (u) {
      if (u.pin) {
        on(u.pin, "click", function (e) { e.preventDefault(); pick(u.slug, true); });
        on(u.pin, "mouseenter", function () { SEL.hover = u.slug; paintSelection(); });
        on(u.pin, "mouseleave", function () { SEL.hover = null; paintSelection(); });
        on(u.pin, "focus", function () { SEL.hover = u.slug; paintSelection(); });
        on(u.pin, "blur", function () { SEL.hover = null; paintSelection(); });
      }
      if (u.strip) {
        var b = qs(".sd2_strip_btn", u.strip) || u.strip;
        on(b, "click", function (e) { e.preventDefault(); pick(u.slug, true); });
        on(b, "mouseenter", function () { SEL.hover = u.slug; paintSelection(); });
        on(b, "mouseleave", function () { SEL.hover = null; paintSelection(); });
      }
    });
    hitShapes(map);
    detailPlans();
    qsa(".sd2_filter").forEach(function (b) {
      on(b, "click", function (e) {
        e.preventDefault();
        SEL.filter = b.getAttribute("data-filter") || "all";
        paintSelection();
      });
    });
    // "See Type X homes" on the type cards and the detail card's type link.
    qsa("[data-filter-type]").forEach(function (b) {
      // No preventDefault: the link carries href="#sd2-select" and the browser's own
      // anchor jump is smoother than anything scripted here.
      on(b, "click", function () {
        var t = b.getAttribute("data-filter-type") || "all";
        SEL.filter = t;
        var first = UNITS.filter(function (u) { return u.typeSlug === t && u.status === "Available"; })[0] ||
                    UNITS.filter(function (u) { return u.typeSlug === t; })[0];
        if (first && first.status !== "Sold") { SEL.selected = first.slug; }
        paintSelection();
      });
    });
    // Secondary "See the flythrough" next to "See These Homes" on each type card (2 Oct): scrolls to
    // 02 · Inside and starts that type's flythrough from the top.
    if (w.SD2_FLY) {
      qsa(".sd2_type_foot [data-filter-type]").forEach(function (b) {
        var m = (b.getAttribute("data-filter-type") || "").match(/-([ab])$/); if (!m) { return; }
        var a = d.createElement("a"); a.href = "#sd2-inside"; a.className = "sd2_btn is-outline-dark is-small"; a.textContent = "See the flythrough";
        a.setAttribute("data-fly-open", m[1]);
        on(a, "click", function (e) { e.preventDefault(); w.SD2_FLY.open(m[1]); });
        b.parentNode.insertBefore(a, b.nextSibling);
      });
    }
    // "Download floor plan" under the buttons on each type card (2 Oct).
    qsa(".sd2_type_foot [data-filter-type]").forEach(function (b) {
      var m = (b.getAttribute("data-filter-type") || "").match(/-([ab])$/), l = m && planPdfLink(m[1]);
      if (l && !qs("[data-plan-pdf]", b.parentNode)) { b.parentNode.appendChild(l); }
    });
    // Default: the first available home, lowest number first (the design's "07" was a placeholder).
    var def = UNITS.filter(function (u) { return u.status === "Available"; })[0] || UNITS[0];
    if (def && def.status !== "Sold") { SEL.selected = def.slug; }
    paintSelection();
    centreMapPan();
    on(w, "resize", centreMapPan);
    // At boot the drawing usually has no height yet, so there is nothing to centre against.
    // Run it again once the image has laid out.
    var mapImg = qs("[data-sd2-map] .sd2_map_base");
    if (mapImg) {
      // Webflow writes sizes="100vw", but under 768px the drawing is laid out at twice the
      // viewport, so that hint makes the browser pick a variant half the resolution it needs
      // and the plan reads soft. Webflow's API refuses to write `sizes` on an Image element,
      // so it is corrected here. If the small candidate has already arrived the browser will
      // fetch a sharper one — worth the extra request on the page's main interaction.
      if (w.matchMedia("(max-width: 767px)").matches) {
        mapImg.setAttribute("sizes", "200vw");
      }
      if (!mapImg.complete) { on(mapImg, "load", centreMapPan); }
    }
  }

  /* ----------------------------------------------------------- 10. sticky bar */
  (function bar() {
    var el = qs("[data-sd2-bar]"), sel = qs("#sd2-select"), reserve = qs("#sd2-reserve");
    if (!el || !sel) { return; }
    var was = null;
    function sync() {
      var r = sel.getBoundingClientRect();
      var show = r.top < w.innerHeight * 0.6;
      if (reserve) {
        var rr = reserve.getBoundingClientRect();
        if (rr.top < w.innerHeight * 0.8 && rr.bottom > 0) { show = false; }   // the form is on screen: no need to nag
      }
      if (show === was) { return; }
      was = show;
      el.classList.toggle("is-visible", show);
    }
    on(w, "scroll", sync, { passive: true });
    sync();
  })();

  /* ----------------------------------------------------------- 11. make it yours */
  (function upgrades() {
    var root = qs("[data-sd2-up]");
    if (!root) { return; }
    var panels = qsa(".sd2_up_panel", root);
    var wide = function () { return w.innerWidth >= 992; };
    var picks = {};   // panel key -> option label

    function openPanel(idx) {
      panels.forEach(function (p, i) {
        var open = i === idx;
        p.classList.toggle("is-open", open);
        ["sd2_up_tab", "sd2_up_title", "sd2_up_pick", "sd2_up_body"].forEach(function (c) {
          var el = qs("." + c, p); if (el) { el.classList.toggle("is-open", open); }
        });
        var tab = qs(".sd2_up_tab", p); if (tab) { tab.setAttribute("aria-expanded", open ? "true" : "false"); }
      });
    }

    function applyTypeFilter() {
      // Flooring / outdoor options are per unit type; show the ones for the selected home.
      var u = SEL.selected && unitBy(SEL.selected);
      var letter = u ? u.letter : "";
      panels.forEach(function (p) {
        var opts = qsa(".sd2_option", p);
        if (!opts.length) { return; }
        var typed = opts.some(function (o) { return letterOf(o.getAttribute("data-name") || "") || (o.getAttribute("data-types") || "").length; });
        if (!typed) { return; }
        var anyVisible = false;
        opts.forEach(function (o) {
          var l = letterOf(o.getAttribute("data-name") || "");
          var types = (o.getAttribute("data-types") || "").toLowerCase();
          var show = !letter || (l ? l === letter : (types ? types.indexOf(letter.toLowerCase()) > -1 : true));
          o.classList.toggle("is-dim", !show);
          if (show) { anyVisible = true; }
        });
        if (!anyVisible) { opts.forEach(function (o) { o.classList.remove("is-dim"); }); }
        // Keep one option active among the visible ones.
        var active = qs(".sd2_option.is-active:not(.is-dim)", p);
        if (!active) {
          var def = qsa(".sd2_option:not(.is-dim)", p).filter(isStandard)[0] || qs(".sd2_option:not(.is-dim)", p);
          if (def) { choose(p, def, true); }
        }
      });
      // Home-specific previews (garage, fireplace) follow the selected home.
      panels.forEach(function (p) {
        var a = qs(".sd2_option.is-active", p);
        if (a && /garage|fire/.test((text(qs(".sd2_option_label", a)) || "").toLowerCase())) { choose(p, a, true); }
      });
    }

    /* An option is "standard" when its CMS Default switch is on, which Webflow
       renders as the Standard tag NOT carrying .w-condition-invisible. */
    function tagsBound(panel) {
      // Same shape as visBound(): the Standard tag only means something once its condition
      // is bound, and an unbound condition shows the tag on every option. A bound one hides
      // it somewhere — either with .w-condition-invisible or by omitting the element.
      var opts = qsa(".sd2_option", panel || root);
      return opts.length > 0 && !opts.every(function (o) { return !isHidden(qs(".sd2_option_tag_std", o)); });
    }
    function isStandard(opt) {
      if (opt.getAttribute("data-default") === "true") { return true; }
      var std = qs(".sd2_option_tag_std", opt);
      if (!std) { return false; }
      var panel = opt.closest ? opt.closest(".sd2_up_panel") : null;
      return tagsBound(panel) && !isHidden(std);
    }
    function markTags(panel) {
      var bound = tagsBound(panel);
      qsa(".sd2_option", panel).forEach(function (o) {
        var up = qs(".sd2_option_tag", o), std = qs(".sd2_option_tag_std", o);
        if (!bound) { if (std) { std.style.display = "none"; } if (up) { up.style.display = ""; } return; }
        if (up) { up.style.display = isStandard(o) ? "none" : ""; }
      });
    }

    /* Big-ticket upgrades (garage, fireplace) preview the selected home's own
       render. The detail card carries four hidden images in a fixed order:
       0 garage as built, 1 garage upgraded, 2 fireplace as built, 3 fireplace upgraded. */
    function unitAsset(idx) {
      var u = SEL.selected && unitBy(SEL.selected);
      if (!u || !u.detail) { return ""; }
      var imgs = qsa(".sd2_detail_assets img", u.detail);
      var img = imgs[idx];
      var src = img ? (img.getAttribute("src") || "") : "";
      return src && !/^data:/.test(src) && !/placeholder/.test(src) ? src : "";
    }

    function previewFor(opt) {
      var label = (text(qs(".sd2_option_label", opt)) || opt.getAttribute("data-label") || "").toLowerCase();
      var own = "";
      var img = qs("img[data-preview]", opt) || qs("img.sd2_option_src", opt) || qs("img", opt);
      own = opt.getAttribute("data-preview") || (img ? (img.currentSrc || img.src) : "");
      own = own && !/^data:/.test(own) ? own : "";
      if (/garage/.test(label)) { return unitAsset(isStandard(opt) ? 0 : 1) || own; }
      if (/fire/.test(label)) { return unitAsset(isStandard(opt) ? 2 : 3) || own; }
      if (/pool/.test(label) && !own) {
        // The pool render lives on the outdoor list's Pool option.
        var pool = qsa(".sd2_option").filter(function (o) { return o !== opt && /pool/.test((text(qs(".sd2_option_label", o)) || "").toLowerCase()); })[0];
        var pimg = pool && (qs("img.sd2_option_src", pool) || qs("img", pool));
        own = pimg ? (pimg.currentSrc || pimg.src) : "";
      }
      return own;
    }

    function choose(panel, opt, silent) {
      qsa(".sd2_option", panel).forEach(function (o) { o.classList.toggle("is-active", o === opt); });
      var label = text(qs(".sd2_option_label", opt)) || opt.getAttribute("data-label") || "";
      var key = panel.getAttribute("data-up") || "";
      picks[key] = label;
      var pickEl = qs(".sd2_up_pick", panel);
      if (pickEl) { pickEl.textContent = label; }
      var pl = qs(".sd2_up_preview_label", panel);
      if (pl) { pl.textContent = label; }
      var prev = qs(".sd2_up_preview img", panel);
      var src = previewFor(opt);
      if (prev && src && prev.getAttribute("src") !== src) {
        prev.removeAttribute("srcset"); prev.removeAttribute("sizes");
        prev.style.opacity = "0";
        var tmp = new Image();
        tmp.onload = function () { prev.src = src; prev.style.transition = "opacity .5s ease"; prev.style.opacity = "1"; };
        tmp.onerror = function () { prev.style.opacity = "1"; };
        tmp.src = src;
      }
      if (!silent) { log("chose", key, label); }
      summary();
    }

    function summary() {
      var box = qs("[data-sd2-summary]");
      if (!box) { return; }
      box.innerHTML = "";
      panels.forEach(function (p) {
        var key = p.getAttribute("data-up") || "";
        var title = text(qs(".sd2_up_title", p)).split(/[\s,&]+/)[0];
        if (!picks[key]) { return; }
        var chip = d.createElement("div");
        chip.className = "sd2_up_chip";
        chip.textContent = title + ": " + picks[key];
        box.appendChild(chip);
      });
    }

    panels.forEach(function (p, i) {
      var tab = qs(".sd2_up_tab", p);
      on(tab, "click", function (e) {
        e.preventDefault();
        var open = p.classList.contains("is-open");
        if (!wide() && open) { openPanel(-1); } else { openPanel(i); }
      });
      qsa(".sd2_option", p).forEach(function (o) {
        on(o, "click", function (e) { e.preventDefault(); choose(p, o); });
      });
      // Default pick: the CMS "Default" switch (visible Standard tag), else the first option.
      markTags(p);
      var def = qsa(".sd2_option", p).filter(isStandard)[0] || qs(".sd2_option", p);
      if (def) { choose(p, def, true); }
      var carousel = qs(".sd2_apps", p);
      if (carousel) {
        // Standard/Upgrade tags on appliances are conditional-visibility bound; until
        // that is set in the Designer both render, so show neither.
        if (!qs(".w-condition-invisible", carousel)) { qsa(".sd2_app_tag, .sd2_app_tag_up", carousel).forEach(function (t) { t.style.display = "none"; }); }
        var count = qsa(".sd2_app", carousel).length;
        picks[p.getAttribute("data-up") || ""] = count + " included";
        var pickEl = qs(".sd2_up_pick", p); if (pickEl) { pickEl.textContent = count + " included"; }
      }
    });
    openPanel(wide() ? 0 : -1);
    on(w, "resize", function () { if (wide() && !qs(".sd2_up_panel.is-open", root)) { openPanel(0); } });
    summary();
    applyTypeFilter();
    d.addEventListener("sd2:selected", applyTypeFilter);
  })();

  /* ----------------------------------------------------------- 12. explore more, VR, finance */
  (function explore() {
    var openers = qsa("[data-sd2-explore-open]"), box = qs(".sd2_explore");
    openers.forEach(function (b) {
      // The button is <a href="#sd2-explore">. Reveal the block synchronously and let the
      // browser jump to it: the old scripted scroll fired 30ms later, against a page whose
      // height was still changing, which is what made it feel like it missed.
      on(b, "click", function () {
        if (!box) { return; }
        box.classList.add("is-open");
        var cta = qs("[data-sd2-explore-cta]"); if (cta) { cta.style.display = "none"; }
      });
    });

    // VR walkthrough: one tab per unit type; the XRai link comes from the type card (data-vr).
    var vrTabs = qsa(".sd2_vr_tab"), vrFrame = qs("[data-sd2-vr-frame]");
    function paintVr(slug) {
      vrTabs.forEach(function (t) { t.classList.toggle("is-active", t.getAttribute("data-type-slug") === slug); });
      if (!vrFrame) { return; }
      var t = TYPES[slug], src = t ? t.vr : "";
      var msg = qs(".sd2_vr_msg", vrFrame), iframe = qs("iframe", vrFrame), title = qs("[data-sd2-vr-title]", vrFrame);
      if (title && t) { title.textContent = "Type " + t.letter + " walkthrough"; }
      // A "coming soon" overlay in the frame means the tours are not open yet: don't pull a
      // multi-megabyte XR scene in underneath something nobody can click through.
      if (qs(".sd2_soon", vrFrame)) { src = ""; }
      if (src) {
        if (!iframe) {
          iframe = d.createElement("iframe");
          iframe.className = "sd2_vr_iframe";
          iframe.setAttribute("title", "VR walkthrough");
          iframe.setAttribute("allow", "fullscreen; xr-spatial-tracking; gyroscope; accelerometer");
          iframe.setAttribute("allowfullscreen", "");
          iframe.setAttribute("loading", "lazy");
          vrFrame.appendChild(iframe);
        }
        if (iframe.getAttribute("src") !== src) { iframe.setAttribute("src", src); }
        iframe.style.display = "";
        if (msg) { msg.style.display = "none"; }
      } else {
        if (iframe) { iframe.style.display = "none"; }
        if (msg) { msg.style.display = ""; }
      }
    }
    vrTabs.forEach(function (t) {
      on(t, "click", function (e) { e.preventDefault(); paintVr(t.getAttribute("data-type-slug")); });
    });
    // TYPES is read by the boot block below, so label and paint once the catalogue is in.
    d.addEventListener("sd2:catalogue", function (e) {
      if (e && e.detail && e.detail.prices) { return; }   // a price repaint is not a new catalogue: leave the tour where it is
      vrTabs.forEach(function (t) {
        // The tab text is CMS-bound to the type name ("Sanford Heart A"); show the short form.
        var tt = TYPES[t.getAttribute("data-type-slug")];
        if (tt && tt.letter) { t.textContent = "Type " + tt.letter; }
      });
      if (vrTabs.length) { paintVr(vrTabs[0].getAttribute("data-type-slug")); }
    });

    // XRai tour fullscreen (6 Nov). Where the browser can't make the tour's frame fullscreen
    // (every iPhone: Safari has no element fullscreen there), the tour's own button posts
    // {type:"xrai-tour-fullscreen", value} to this page and expects us to enlarge it; until
    // now nothing listened, so the button flipped to ✕ and the tour stayed in its box.
    // Covers the inline tour and the #sd2-vr-modal one: the frame is found by who sent it.
    (function () {
      var XRAI = "https://360.xrai.co.za", root = d.documentElement, big = null;
      var st = d.createElement("style");
      st.textContent = "iframe.sd2-vr-fs{position:fixed!important;top:0!important;left:0!important;right:0!important;bottom:0!important;" +
        "width:100vw!important;height:100vh!important;height:100dvh!important;max-width:none!important;max-height:none!important;" +
        "margin:0!important;border:0!important;border-radius:0!important;transform:none!important;z-index:2147483647!important;background:#000}" +
        "html.sd2-vr-fs-on,html.sd2-vr-fs-on body{overflow:hidden!important}";
      d.head.appendChild(st);
      function setBig(f) {
        if (big && big !== f) { big.classList.remove("sd2-vr-fs"); }
        big = f;
        if (f) { f.classList.add("sd2-vr-fs"); }
        root.classList.toggle("sd2-vr-fs-on", !!f);
      }
      window.addEventListener("message", function (e) {
        if (e.origin !== XRAI) { return; }
        var m = e.data;
        if (!m || m.type !== "xrai-tour-fullscreen") { return; }
        var f = [].slice.call(d.querySelectorAll("iframe")).filter(function (x) { return x.contentWindow === e.source; })[0];
        if (!f) { return; }
        if (m.value) { setBig(f); } else if (big === f) { setBig(null); }
      });
      // The modal closes on Back; don't leave the page locked behind an enlarged frame.
      window.addEventListener("popstate", function () { if (big) { setBig(null); } });
    })();

    // Bond calculator. Defaults come from the Properties CMS item (interest, term, deposit).
    var cfg = qs("[data-sd2-fin-config]");
    var CALC = { price: 0, dep: cfg ? num(cfg.getAttribute("data-deposit")) || 10 : 10,
                 rate: cfg ? num(cfg.getAttribute("data-rate")) || 11.25 : 11.25,
                 years: cfg ? num(cfg.getAttribute("data-years")) || 20 : 20, touched: false };
    /* Purchase price is not a free number: it can only be one of the prices the homes
       actually sell for. The slider becomes an index over that (sorted, de-duplicated)
       list, so every stop is a real price and there is nothing in between to land on. */
    var PRICES = [];
    function buildPrices() {
      var seen = {};
      PRICES = [];
      UNITS.forEach(function (u) { if (u.price && !seen[u.price]) { seen[u.price] = 1; PRICES.push(u.price); } });
      if (PRE) { PRICES = fromPrice() ? [fromPrice()] : []; }
      PRICES.sort(function (a, b) { return a - b; });
      qsa("input[data-calc=price]").forEach(function (inp) {
        if (!PRICES.length) { return; }
        inp.min = "0";
        inp.max = String(PRICES.length - 1);
        inp.step = "1";
        // One price across the whole development: nothing to choose, so don't pretend.
        inp.disabled = PRICES.length < 2;
        var host = inp.parentNode;
        if (host && host.setAttribute) { host.setAttribute("data-stops", String(PRICES.length)); }
      });
    }
    function priceAt(i) { return PRICES[Math.max(0, Math.min(PRICES.length - 1, Math.round(i)))] || 0; }
    function priceIndex(p) {
      var best = 0, gap = Infinity;
      PRICES.forEach(function (v, i) { var g = Math.abs(v - p); if (g < gap) { gap = g; best = i; } });
      return best;
    }
    function monthly(price, depPct, rate, years) {
      var loan = price - Math.round(price * depPct / 100), r = rate / 100 / 12, n = years * 12;
      return r > 0 ? loan * r / (1 - Math.pow(1 + r, -n)) : loan / n;
    }
    function paintFinance() {
      var u = SEL.selected && unitBy(SEL.selected);
      var price = CALC.touched && CALC.price ? CALC.price : (u ? u.price : 0);
      if (PRE) { price = fromPrice(); u = null; }
      if (XP && !MP.ok) { return; }   // per-home and derived figures: members only
      if (!price) { return; }
      var dep = Math.round(price * CALC.dep / 100), loan = price - dep, m = monthly(price, CALC.dep, CALC.rate, CALC.years);
      qsa("[data-sd2-fin]").forEach(function (el) {
        var k = el.getAttribute("data-sd2-fin");
        if (k === "price") { el.textContent = money(price); }
        else if (k === "deposit") { el.textContent = money(dep); }
        else if (k === "bond") { el.textContent = money(loan); }
        else if (k === "monthly") { el.textContent = money(m); }
        else if (k === "transfer") { el.textContent = "R0"; }
        else if (k === "dep-pct") { el.textContent = CALC.dep + "%"; }
        else if (k === "rate") { el.textContent = CALC.rate + "%"; }
        else if (k === "years") { el.textContent = CALC.years + " years"; }
        else if (k === "home") { el.textContent = u ? "Home " + u.n : ""; }
        else if (k === "levies") { el.textContent = XP ? (u ? mny(u.levy) : "") : (u && u.detail ? text(qs("[data-sd2-detail=levies]", u.detail)) : ""); }
        else if (k === "rates") { el.textContent = XP ? (u ? mny(u.rates) : "") : (u && u.detail ? text(qs("[data-sd2-detail=rates]", u.detail)) : ""); }
        else if (k === "note") { el.textContent = "Based on " + (PRE ? "the from price of " + money(price) : (u ? "home " + u.n : "the selected home") + " at " + money(price)) + ", " + CALC.dep + "% deposit, " + CALC.rate + "% over " + CALC.years + " years. Indicative only."; }
      });
      // "+ est. levies & rates" only when the CMS has figures for this home.
      var lev = qs("[data-sd2-fin=levies]"), rat = qs("[data-sd2-fin=rates]"), sub = qs(".sd2_calc_sub");
      if (sub) { sub.style.display = (text(lev) || text(rat)) ? "" : "none"; }
      qsa("input[data-calc]").forEach(function (inp) {
        var k = inp.getAttribute("data-calc");
        if (k === "price") { inp.value = priceIndex(price); inp.setAttribute("aria-valuetext", money(price)); }
        if (k === "deposit") { inp.value = CALC.dep; }
        if (k === "rate") { inp.value = CALC.rate; }
        if (k === "years") { inp.value = CALC.years; }
      });
    }
    qsa("input[data-calc]").forEach(function (inp) {
      on(inp, "input", function () {
        var k = inp.getAttribute("data-calc"), v = num(inp.value);
        if (k === "price") { CALC.price = priceAt(v); CALC.touched = true; }
        else if (k === "deposit") { CALC.dep = v; }
        else if (k === "rate") { CALC.rate = v; }
        else if (k === "years") { CALC.years = v; }
        paintFinance();
      });
    });
    var drawer = qs("[data-sd2-calc]"), backdrop = qs("[data-sd2-calc-backdrop]");
    function setCalc(open) {
      if (drawer) { drawer.classList.toggle("is-open", open); drawer.setAttribute("aria-hidden", open ? "false" : "true"); }
      if (backdrop) { backdrop.classList.toggle("is-open", open); }
      d.documentElement.classList.toggle("sd2-calc-open", open);
    }
    qsa("[data-sd2-calc-open]").forEach(function (b) { on(b, "click", function (e) { e.preventDefault(); paintFinance(); setCalc(true); }); });
    qsa("[data-sd2-calc-close]").forEach(function (b) { on(b, "click", function (e) { e.preventDefault(); setCalc(false); }); });
    on(backdrop, "click", function () { setCalc(false); });
    on(d, "keydown", function (e) { if (e.key === "Escape") { setCalc(false); } });
    d.addEventListener("sd2:selected", function () { CALC.touched = false; paintFinance(); });
    d.addEventListener("sd2:catalogue", function () { buildPrices(); paintFinance(); });
    buildPrices();
    paintFinance();
  })();

  /* ----------------------------------------------------------- 13. maps (click-to-load, no third-party bytes until asked)

     "Show on Street Map" in section 07 opens a MapLibre GL map on OpenFreeMap vector tiles
     (free, no key, no cookies; OSM attribution shown in the corner). The style is built here,
     not loaded: only the layers worth seeing - water, parks, roads ranked by importance, suburb
     names and major road names - in Sanford's cream / sand / clay palette. No POIs from the
     tiles; the only places on the map are Sanford Heart and the section 06 rows that carry
     data-lat / data-lng (edit those in the Designer and the map follows).

     MapLibre (UMD, pinned + SRI) is fetched when the section comes within a screen of view, so
     the click is instant; nothing loads for visitors who never get there. No WebGL, or the
     library fails to load -> the old OpenStreetMap iframe. */
  (function maps() {
    var lat = -25.7915, lng = 28.2430;
    var cfg = qs("[data-sd2-geo]");
    if (cfg) { lat = num(cfg.getAttribute("data-lat")) || lat; lng = num(cfg.getAttribute("data-lng")) || lng; }
    var ML = {
      js: "https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.0/dist/maplibre-gl.js",
      jsSri: "sha384-5+cfbwT0iiub6VsQAdn6yz16nr6sDiQoHx6tm4O8OVYXHYOxcffFmCJBL0dgdvGp",
      css: "https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.0/dist/maplibre-gl.css",
      cssSri: "sha384-uTttxo/aOKbdE5RlD/SPzSDoDmNvGlUYPjONi2MN/b7c9HPSvW07OIuyP7uL6jxK"
    };
    var mlP = null;
    function loadML() {
      if (w.maplibregl) { return Promise.resolve(w.maplibregl); }
      if (mlP) { return mlP; }
      mlP = new Promise(function (res, rej) {
        var l = d.createElement("link");
        l.rel = "stylesheet"; l.href = ML.css; l.integrity = ML.cssSri; l.crossOrigin = "anonymous";
        d.head.appendChild(l);
        var sc = d.createElement("script");
        sc.src = ML.js; sc.integrity = ML.jsSri; sc.crossOrigin = "anonymous"; sc.async = true;
        sc.onload = function () { if (w.maplibregl) { res(w.maplibregl); } else { rej(new Error("maplibre missing")); } };
        sc.onerror = rej;
        d.head.appendChild(sc);
      });
      mlP.catch(function () { mlP = null; });
      return mlP;
    }
    function webgl() {
      try { var c = d.createElement("canvas"); return !!(w.WebGL2RenderingContext && c.getContext("webgl2")) || !!c.getContext("webgl"); } catch (e) { return false; }
    }

    function osm() {
      var dLat = 0.006, dLng = 0.009;
      var bbox = [lng - dLng, lat - dLat, lng + dLng, lat + dLat].join("%2C");
      return "https://www.openstreetmap.org/export/embed.html?bbox=" + bbox + "&layer=mapnik&marker=" + lat + "%2C" + lng;
    }
    function inject(host) {
      if (!host || qs("iframe", host)) { return; }
      var f = d.createElement("iframe");
      f.className = "sd2_map_iframe";
      f.setAttribute("title", "Map of 314 Sanford Street, Waterkloof Ridge");
      f.setAttribute("loading", "lazy");
      f.setAttribute("referrerpolicy", "no-referrer-when-downgrade");
      f.src = osm();
      host.appendChild(f);
    }

    /* ---- the style: Sanford's palette over OpenMapTiles layers */
    var C = { bg: "#EEE9E1", park: "#DDE0CE", green: "#E3E3D5", water: "#C9D4D2", bld: "#E6DFD5",
      minor: "#FBF8F3", mid: "#FFFFFF", midCase: "#DDD3C6", major: "#FFFDF9", majorCase: "#D2BFA8",
      mw: "#EBD3B5", mwCase: "#C79A6E", label: "#6E6458", place: "#9A8D7E", halo: "#F6F3EE", clay: "#A9754B" };
    function wz(a, b) { return ["interpolate", ["exponential", 1.6], ["zoom"], 10, a, 17, b]; }
    function cls(list) { return ["match", ["get", "class"], list, true, false]; }
    function road(id, list, color, width, minzoom) {
      return { id: id, type: "line", source: "omt", "source-layer": "transportation", minzoom: minzoom || 0,
        filter: ["all", cls(list), ["!=", ["get", "brunnel"], "tunnel"]],
        layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": color, "line-width": width } };
    }
    function style() {
      var F = ["Noto Sans Regular"], FB = ["Noto Sans Bold"];
      return {
        version: 8,
        glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
        sources: { omt: { type: "vector", url: "https://tiles.openfreemap.org/planet",
          attribution: '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">&copy; OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' } },
        layers: [
          { id: "bg", type: "background", paint: { "background-color": C.bg } },
          { id: "green", type: "fill", source: "omt", "source-layer": "landcover", filter: cls(["wood", "grass", "scrub"]), paint: { "fill-color": C.green, "fill-opacity": 0.8 } },
          { id: "park", type: "fill", source: "omt", "source-layer": "park", paint: { "fill-color": C.park, "fill-opacity": 0.9 } },
          { id: "water", type: "fill", source: "omt", "source-layer": "water", paint: { "fill-color": C.water } },
          { id: "waterway", type: "line", source: "omt", "source-layer": "waterway", minzoom: 12, paint: { "line-color": C.water, "line-width": ["interpolate", ["linear"], ["zoom"], 12, 0.6, 17, 2.5] } },
          { id: "building", type: "fill", source: "omt", "source-layer": "building", minzoom: 14.5, paint: { "fill-color": C.bld, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 14.5, 0, 15.5, 0.9] } },
          road("minor", ["minor", "service"], C.minor, wz(0.2, 6), 12.5),
          road("mid-case", ["secondary", "tertiary"], C.midCase, wz(1, 12), 10.5),
          road("mid", ["secondary", "tertiary"], C.mid, wz(0.6, 10), 10.5),
          road("major-case", ["primary", "trunk"], C.majorCase, wz(1.5, 15)),
          road("major", ["primary", "trunk"], C.major, wz(1, 12.5)),
          road("mw-case", ["motorway"], C.mwCase, wz(1.8, 17)),
          road("mw", ["motorway"], C.mw, wz(1.2, 14)),
          { id: "place", type: "symbol", source: "omt", "source-layer": "place", minzoom: 11,
            filter: cls(["suburb", "neighbourhood", "quarter"]),
            layout: { "text-field": ["upcase", ["get", "name"]], "text-font": F, "text-size": ["interpolate", ["linear"], ["zoom"], 11, 9, 15, 11],
              "text-letter-spacing": 0.2, "text-max-width": 7, "text-padding": 6 },
            paint: { "text-color": C.place, "text-halo-color": C.halo, "text-halo-width": 1.4 } },
          { id: "road-name", type: "symbol", source: "omt", "source-layer": "transportation_name", minzoom: 12.5,
            filter: cls(["motorway", "trunk", "primary", "secondary"]),
            layout: { "symbol-placement": "line", "text-field": ["coalesce", ["get", "name"], ""], "text-font": F,
              "text-size": ["interpolate", ["linear"], ["zoom"], 12.5, 9.5, 16, 12], "text-letter-spacing": 0.03, "symbol-spacing": 320 },
            paint: { "text-color": C.label, "text-halo-color": C.minor, "text-halo-width": 1.6 } },
          { id: "road-ref", type: "symbol", source: "omt", "source-layer": "transportation_name", minzoom: 9,
            filter: ["all", cls(["motorway", "trunk"]), ["has", "ref"]],
            layout: { "symbol-placement": "line", "text-field": ["get", "ref"], "text-font": FB, "text-size": 10,
              "text-rotation-alignment": "viewport", "symbol-spacing": 420, "text-letter-spacing": 0.06 },
            paint: { "text-color": "#FCFAF7", "text-halo-color": C.clay, "text-halo-width": 3.5 } }
        ]
      };
    }

    /* ---- the places. Primary: the section 06 rows with coordinates - DOM pins with a label and
       drive time. Secondary: every place in the points-of-interest modal whose name carries
       data-lat / data-lng - small dots drawn by the map itself, whose names show only where they
       fit (MapLibre's label collision), so the map thins itself out on a phone. */
    function places() {
      return qsa("[data-lat][data-lng]").filter(function (el) { return el !== cfg && !!qs(".sd2_nearby_place", el) && !el.closest("[data-sd2-poi]"); }).map(function (el) {
        var t = qs(".sd2_nearby_time", el);
        return { lat: num(el.getAttribute("data-lat")), lng: num(el.getAttribute("data-lng")),
          name: (qs(".sd2_nearby_place", el).textContent || "").trim(), time: t ? t.textContent.trim() : "" };
      }).filter(function (p) { return p.lat && p.lng; });
    }
    function extras(skip) {
      var seen = {};
      skip.forEach(function (p) { seen[p.name.toLowerCase()] = 1; });
      return qsa("[data-sd2-poi] .sd2_nearby_place[data-lat][data-lng]").map(function (el) {
        var row = el.closest(".sd2_nearby_row") || el.parentNode;
        var t = row ? qs(".sd2_nearby_time", row) : null;
        return { lat: num(el.getAttribute("data-lat")), lng: num(el.getAttribute("data-lng")),
          name: (el.textContent || "").trim(), time: t ? t.textContent.trim() : "" };
      }).filter(function (p) {
        var k = p.name.toLowerCase();
        if (!p.lat || !p.lng || seen[k]) { return false; }
        seen[k] = 1; return true;
      });
    }
    function geo(list) {
      return { type: "FeatureCollection", features: list.map(function (p, i) {
        return { type: "Feature", id: i, geometry: { type: "Point", coordinates: [p.lng, p.lat] },
          properties: { name: p.name, time: p.time, rank: i, img: p.img || "" } };
      }) };
    }
    function el(tag, cl, text) { var e = d.createElement(tag); e.className = cl; if (text) { e.textContent = text; } return e; }

    /* Secondary places. The DOM pins (Sanford + section 06) sit above the canvas, where the
       map's label collision cannot see them, so each one also gets an invisible "blocker"
       symbol the exact size of its pin: the small labels then give way to the big ones instead
       of sliding underneath them. Tapping a dot always shows its name. */
    function secondary(ml, list, doms) {
      if (!map) { return; }
      var small = w.matchMedia("(max-width: 767px)").matches;
      var blk = doms.map(function (o, i) {
        var pt = map.project(o.ll), r = o.el.getBoundingClientRect(), c = map.getCanvas().getBoundingClientRect();
        qsa("*", o.el).forEach(function (k) {
          var q = k.getBoundingClientRect();
          if (q.width && q.height) { r = { left: Math.min(r.left, q.left), top: Math.min(r.top, q.top), right: Math.max(r.right, q.right), bottom: Math.max(r.bottom, q.bottom) }; }
        });
        // anchored on the pin's point: "bottom" when the whole pin is above it (the places),
        // "center" with a box mirrored around it when it straddles it (Sanford's name tag)
        var L = r.left - c.left - pt.x, R = r.right - c.left - pt.x, T = r.top - c.top - pt.y, B = r.bottom - c.top - pt.y;
        var above = B <= 8, W, H;
        if (above) { W = 2 * Math.max(-L, R); H = -T; } else { W = 2 * Math.max(-L, R); H = 2 * Math.max(-T, B); }
        W = Math.max(1, Math.ceil(W)); H = Math.max(1, Math.ceil(H));
        var id = "sd2-blk-" + i;
        if (!map.hasImage(id)) { map.addImage(id, { width: W, height: H, data: new Uint8Array(W * H * 4) }); }
        return { lat: o.ll[1], lng: o.ll[0], name: "", time: "", img: id, anchor: above ? "bottom" : "center" };
      });
      var bf = geo(blk);
      bf.features.forEach(function (f, i) { f.properties.anchor = blk[i].anchor; });
      map.addSource("sd2-more", { type: "geojson", data: geo(list) });
      map.addSource("sd2-blk", { type: "geojson", data: bf });
      // same marker as the section 06 pins (.sd2_mk_dot): 12px solid clay, 3px cream ring, soft shadow
      map.addLayer({ id: "sd2-more-shadow", type: "circle", source: "sd2-more",
        paint: { "circle-radius": 11, "circle-color": "rgba(28,26,23,.3)", "circle-blur": 0.7, "circle-translate": [0, 2] } });
      map.addLayer({ id: "sd2-more-dot", type: "circle", source: "sd2-more",
        paint: { "circle-radius": 6, "circle-color": C.clay, "circle-stroke-color": "#FCFAF7", "circle-stroke-width": 3 } });
      map.addLayer({ id: "sd2-more-label", type: "symbol", source: "sd2-more", minzoom: small ? 11.5 : 12.3,
        layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": small ? 10 : 11,
          "text-max-width": small ? 7 : 9, "text-line-height": 1.15, "text-padding": small ? 6 : 4,
          "text-variable-anchor": ["left", "right", "top", "bottom"], "text-radial-offset": 1.1, "text-justify": "auto",
          "symbol-sort-key": ["get", "rank"] },
        paint: { "text-color": C.label, "text-halo-color": C.halo, "text-halo-width": 1.6 } });
      // added last, so placed first: the pins claim their space before any small label does
      map.addLayer({ id: "sd2-blk", type: "symbol", source: "sd2-blk",
        layout: { "icon-image": ["get", "img"], "icon-anchor": ["get", "anchor"],
          "icon-allow-overlap": true, "icon-ignore-placement": false, "icon-padding": 2 },
        paint: { "icon-opacity": 0 } });
      var tip = null;
      map.on("click", "sd2-more-dot", function (e) {
        var f = e.features && e.features[0]; if (!f) { return; }
        if (tip) { tip.remove(); }
        var box = el("div", "sd2_mk_tip");
        box.appendChild(el("span", "sd2_mk_tip_name", f.properties.name));
        if (f.properties.time) { box.appendChild(el("span", "sd2_mk_time", f.properties.time)); }
        tip = new ml.Popup({ closeButton: false, offset: 10, className: "sd2_mk_pop", maxWidth: "220px" })
          .setLngLat(f.geometry.coordinates).setDOMContent(box).addTo(map);
      });
      map.on("mouseenter", "sd2-more-dot", function () { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", "sd2-more-dot", function () { map.getCanvas().style.cursor = ""; });
    }

    var map = null;
    function build(host) {
      if (map) { map.resize(); return; }
      if (!webgl()) { inject(host); return; }
      loadML().then(function (ml) {
        if (map) { return; }
        // MapLibre sets position:relative on its container, which would collapse the absolutely
        // positioned host to zero height - so the map gets its own filling box inside it.
        var box = d.createElement("div");
        box.className = "sd2_map_gl";
        box.style.cssText = "position:absolute;top:0;right:0;bottom:0;left:0";
        host.appendChild(box);
        map = new ml.Map({
          container: box, style: style(), center: [lng, lat], zoom: 13.5, minZoom: 10, maxZoom: 17.5,
          attributionControl: { compact: true }, cooperativeGestures: true,
          dragRotate: false, pitchWithRotate: false, touchPitch: false, renderWorldCopies: false
        });
        map.touchZoomRotate.disableRotation();
        map.addControl(new ml.NavigationControl({ showCompass: false }), "bottom-right");
        var home = el("div", "sd2_mk");
        var pin = el("div", "sd2_mk_pin"); pin.appendChild(el("div", "sd2_mk_mono", "SH"));
        home.appendChild(pin); home.appendChild(el("div", "sd2_mk_name", "Sanford Heart"));
        new ml.Marker({ element: home, anchor: "bottom" }).setLngLat([lng, lat]).addTo(map);
        home.style.zIndex = "2";   // the home always sits above a neighbouring label
        var b = new ml.LngLatBounds([lng, lat], [lng, lat]);
        var small = w.matchMedia("(max-width: 767px)").matches;
        var prim = places(), doms = [{ el: home, ll: [lng, lat] }];
        prim.forEach(function (p) {
          // Label sits centred above its dot, so it can never run off either edge of the view
          // (the fit padding below leaves half a label's width on each side).
          var m = el("div", "sd2_mk_poi");
          var tx = el("span", "sd2_mk_text", p.name);
          if (p.time) { tx.appendChild(el("span", "sd2_mk_time", p.time)); }
          m.appendChild(tx);
          m.appendChild(el("span", "sd2_mk_dot"));
          new ml.Marker({ element: m, anchor: "bottom", offset: [0, 6] }).setLngLat([p.lng, p.lat]).addTo(map);
          doms.push({ el: m, ll: [p.lng, p.lat] });
          b.extend([p.lng, p.lat]);
          // on wide screens, mirror each place through Sanford so the view is centred on the home;
          // on a phone the width is too precious - just fit the places tightly.
          if (!small) { b.extend([2 * lng - p.lng, 2 * lat - p.lat]); }
        });
        map.fitBounds(b, { padding: small ? { top: 110, bottom: 70, left: 95, right: 75 } : { top: 110, bottom: 100, left: 120, right: 120 }, maxZoom: 14.5, duration: 0 });
        var more = extras(prim);
        if (more.length) { map.once("load", function () { secondary(ml, more, doms); }); }
        log("map ready", prim.length + " + " + more.length + " places");
      }).catch(function (err) { log("map fallback", err); inject(host); });
    }

    // Section 07 is the street map itself: it builds as it comes within half a screen of view.
    // (The old aerial toggle below still works if the overlay is ever put back.)
    var aerial = qs(".sd2_aerial_map");
    function host() { return qs(".sd2_aerial_map_host", aerial) || aerial; }
    // auto when the map layer is shown by the Designer (no aerial picture over it)
    var auto = !!aerial && w.getComputedStyle(aerial).display !== "none";
    if (aerial && "IntersectionObserver" in w) {
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (e) {
          if (!e.isIntersecting) { return; }
          if (e.target === aerial) { io.unobserve(aerial); build(host()); }
          else { io.unobserve(e.target); if (webgl()) { loadML().catch(function () {}); } }
        });
      }, { rootMargin: "50% 0px" });
      if (auto) { io.observe(aerial); } else { io.observe(aerial.parentNode || aerial); }
    } else if (auto) { build(host()); }
    qsa("[data-sd2-map-load]").forEach(function (b) {
      on(b, "click", function (e) {
        e.preventDefault();
        inject(b.closest(".sd2_loc_map"));
        b.style.display = "none";
      });
    });
    qsa("[data-sd2-aerial-toggle]").forEach(function (b) {
      on(b, "click", function (e) {
        e.preventDefault();
        if (!aerial) { return; }
        var open = !aerial.classList.contains("is-open");
        aerial.classList.toggle("is-open", open);
        if (open) { build(qs(".sd2_aerial_map_host", aerial) || aerial); }
        qsa("[data-sd2-aerial-toggle][data-label-open]").forEach(function (x) {
          x.textContent = open ? x.getAttribute("data-label-open") : x.getAttribute("data-label-closed");
        });
      });
    });
  })();

  /* ----------------------------------------------------------- 15. pre-launch: countdown, waitlist, gate

     Everything here is off unless the page says data-sd2-phase="prelaunch".

     THE WAITLIST IS MEMBERSTACK. Joining is a passwordless sign-up (email + mobile,
     then a 6-digit code) onto the Sanford Heart plan; the homes someone wants live on the
     member as "waitlist-homes", the date as "waitlist-joined". Being on that plan is what
     lifts the blur off the availability selector and the prices.

     The section 09 form (#reservation-form) stays a native Webflow form: once Memberstack
     has the member, the same submit is let through to Webflow, so the sales team keeps its
     form notification and submissions export. A join from anywhere else on the page
     (hero, nav, the gate, a home's card) finishes by filling that form and submitting it
     too, so every new waitlist member reaches the team the same way.

     The blur is presentation, not security: prices are in the page source for anyone who
     reads HTML. Per-home prices are hidden in the page itself before launch (the detail
     cards show the home's price as "From R…" with a note that actual pricing is released at launch).

     Memberstack calls are the DOM package's own: sendMemberSignupPasswordlessEmail,
     signupMemberPasswordless, sendMemberLoginPasswordlessEmail, loginMemberPasswordless,
     addPlan, updateMember, getCurrentMember. None of them redirect, so the app's global
     "after signup" redirect and the plan's own redirect never fire from this page. */
  (function prelaunch() {
    if (!PHASED) { return; }
    /* Live (after launch, or data-sd2-phase="live"): the same sign-up and the same gate, but no
       countdown, no waitlist form and no waitlist wording. Section 09 is the reservation
       again (heartland-reserve.js owns it) - except that a visitor who hasn't signed up is
       asked to first. The Designer's copy is the pre-launch copy; LIVE_COPY below swaps it,
       and any element can carry its own data-sd2-live-text (and data-sd2-live-href) instead. */
    var LIVE = !PRE;
    var html = d.documentElement;
    var ST = { ms: null, member: null, onList: false, homes: [], pendingHomes: [], email: "", phone: "",
               mode: "signup", after: null, busy: false, pass: false };

    /* ---------------- countdown */
    // Spelled out by hand: Intl's short month is "Sept" in some locales and "Sep" in others.
    var DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    function launchLabel(long) {
      if (!LAUNCH) { return ""; }
      // Always Johannesburg time (UTC+2, no daylight saving), whatever the visitor's clock says.
      var dt = new Date(LAUNCH + 2 * 3600 * 1000);
      var day = DAYS[dt.getUTCDay()], mon = MONTHS[dt.getUTCMonth()];
      var time = pad(dt.getUTCHours()) + ":" + pad(dt.getUTCMinutes());
      return long ? day + " " + dt.getUTCDate() + " " + mon + " · " + time
                  : day.slice(0, 3) + " " + dt.getUTCDate() + " " + mon.slice(0, 3) + " · " + time;
    }
    var pad = function (n) { return (n < 10 ? "0" : "") + n; };
    function tick() {
      var left = Math.max(0, LAUNCH - Date.now());
      var s = Math.floor(left / 1000), dd = Math.floor(s / 86400), hh = Math.floor(s % 86400 / 3600),
          mm = Math.floor(s % 3600 / 60), ss = s % 60;
      qsa("[data-sd2-cd]").forEach(function (el) {
        var k = el.getAttribute("data-sd2-cd");
        el.textContent = k === "d" ? pad(dd) : k === "h" ? pad(hh) : k === "m" ? pad(mm) : pad(ss);
      });
      var live = LAUNCH && left <= 0;
      html.classList.toggle("sd2-launched", !!live);
      qsa("[data-sd2-launch-label]").forEach(function (el) {
        var long = el.getAttribute("data-sd2-launch-label") !== "short";
        el.textContent = live ? "Sanford Heart is live" : (long ? "Launching " : "") + launchLabel(long);
      });
      // The sticky bar trades the selected home for the countdown before launch.
      var bar = qs("[data-sd2-bar]");
      if (bar && !html.classList.contains("sd2-member")) {
        var no = qs(".sd2_bar_no", bar), ty = qs(".sd2_bar_type", bar), pr = qs(".sd2_bar_price", bar);
        if (no) { no.textContent = "SH"; }
        if (ty) { ty.textContent = live ? "Sanford Heart is live" : "Launching in"; }
        if (pr) { pr.textContent = live ? "" : (dd ? dd + "d " : "") + pad(hh) + "h " + pad(mm) + "m " + pad(ss) + "s"; }
      }
      return live;
    }
    if (PRE && LAUNCH) { tick(); var cdTimer = setInterval(function () { if (tick()) { clearInterval(cdTimer); flip(); } }, 1000); }
    /* The scheduled flip. The phase is decided when the page loads, so a visitor who has it open
       at launch gets a fresh load - unless they're mid sign-up or typing in a form, in which case
       it waits until they're done. */
    function flip() {
      if (forced) { return; }
      var a = d.activeElement;
      var typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && String(a.value || "").length;
      if (html.classList.contains("sd2-auth-open") || typing || ST.busy) { setTimeout(flip, 4000); return; }
      w.location.reload();
    }

    /* ---------------- prices: only ever the from-price, and only once you're on the list.
       Until then the head CSS swaps each value for "Join waitlist to see pricing" (the headline
       prices) or a dash (figures derived from the price), so the calculator can't give it away. */
    function paintPrices() {
      var f = fromPrice();
      /* The "from" prices (hero card, type cards, waitlist row) are deliberately NOT gated: signed-out
         visitors see the development's from-price. Per-home prices and the finance figures stay gated. */
      qsa(".sd2_fin_val[data-sd2-fin=price], .sd2_fin_note")
        .forEach(function (el) { el.setAttribute("data-sd2-price", ""); });
      qsa("[data-sd2-fin], .sd2_calc_row_val, .sd2_calc_big").forEach(function (el) {
        if (el.hasAttribute("data-sd2-price") || /^(home|rate|years|dep-pct)$/.test(el.getAttribute("data-sd2-fin") || "")) { return; }
        el.setAttribute("data-sd2-price", "derived");
      });
      qsa("[data-sd2-wl=from]").forEach(function (el) { paintFrom(el, f, "On consultation"); });
    }
    /* Delegated clicks below listen in the CAPTURE phase on document. nativeAnchors() stops
       propagation at every in-page link in the bubble phase, so a bubble listener up here
       would never hear a click on an <a href="#sd2-reserve">. */
    // A hidden price is a door, not a dead end - and so is the bond calculator, which is
    // nothing but prices until you're on the list.
    on(d, "click", function (e) {
      var p = e.target.closest && e.target.closest("[data-sd2-price], [data-sd2-calc-open]");
      if (!p || !GATED || html.classList.contains("sd2-member")) { return; }
      e.preventDefault();
      e.stopPropagation();
      openAuth("email");
    }, true);

    /* ---------------- Memberstack */
    function whenMs(cb) {
      var t0 = Date.now();
      (function poll() {
        if (w.$memberstackDom) { ST.ms = w.$memberstackDom; cb(ST.ms); return; }
        if (Date.now() - t0 > 12000) { log("memberstack never arrived"); cb(null); return; }
        setTimeout(poll, 80);
      })();
    }
    function onPlan(m) {
      return !!(m && (m.planConnections || []).some(function (p) {
        return p.planId === MS_PLAN && p.active !== false && String(p.status || "").toUpperCase() !== "CANCELED";
      }));
    }
    function homesFrom(str) {
      var out = [];
      String(str || "").replace(/\d+/g, function (n) { n = String(parseInt(n, 10)); if (out.indexOf(n) < 0) { out.push(n); } });
      return out.sort(function (a, b) { return a - b; });
    }
    var homesLabel = function (list) { return list.length ? list.map(function (n) { return "Home " + n; }).join(", ") : ""; };

    function setMember(m) {
      ST.member = m || null;
      ST.onList = onPlan(m);
      ST.homes = m && m.customFields ? homesFrom(m.customFields["waitlist-homes"]) : [];
      /* ONE LIST. The bar's heart used to write its own "favourite-homes" field, so a home
         could be on the waitlist (what the cards said) and missing from the heart's count and
         list (and the other way round) - which read as "the card is lying". The heart now saves
         to the waitlist, and any old favourites are folded in once, on the next sign-in. */
      var legacy = m && m.customFields ? homesFrom(m.customFields["favourite-homes"]) : [];
      if (legacy.length && ST.ms) {
        var merged = homesFrom(ST.homes.concat(legacy).join(","));
        ST.homes = merged;
        ST.ms.updateMember({ customFields: { "waitlist-homes": homesLabel(merged), "favourite-homes": "" } })
          .catch(function (e) { log("merge favourites", e && e.message); });
      }
      html.classList.toggle("sd2-member", ST.onList);
      html.classList.toggle("sd2-signed-in", !!m);
      html.classList.add("sd2-auth-known");
      xpMember(ST.onList);   // prices from Xano (switch): fetch the per-home figures for a member, drop them on sign-out
      paintWaitlist();
      paintSelected();
      d.dispatchEvent(new CustomEvent("sd2:member", { detail: ST.member }));
    }

    function msError(err) {
      var code = err && err.code ? String(err.code) : "";
      var msg = err && err.message ? String(err.message) : "";
      if (/invalid-token|expired/i.test(code + msg)) { return "That code didn't work. Check the latest email, or send a new one."; }
      if (/disposable/i.test(code + msg)) { return "Please use a personal or work email address."; }
      if (/invalid-email/i.test(code) || /valid email/i.test(msg)) { return "That email address doesn't look right."; }
      if (/rate|too many/i.test(code + msg)) { return "Too many attempts. Wait a minute and try again."; }
      return msg || "Something went wrong. Please try again.";
    }

    // Everything a new or returning member should carry, merged over what they already have.
    function memberFields(extra) {
      var cf = {};
      var have = ST.member && ST.member.customFields ? ST.member.customFields : {};
      var homes = homesFrom([ (have["waitlist-homes"] || ""), (extra.homes || []).join(",") ].join(","));
      if (extra.replaceHomes) { homes = homesFrom((extra.homes || []).join(",")); }
      cf["waitlist-homes"] = homesLabel(homes);
      if (!have["waitlist-joined"]) { cf["waitlist-joined"] = new Date().toISOString().slice(0, 10); }
      if (extra.phone) { cf["mobile-number"] = extra.phone; }
      if (extra.first) { cf["first-name"] = extra.first; }
      if (extra.last) { cf["last-name"] = extra.last; }
      return cf;
    }

    /* ---------------- CRM: Property Funnels (LeadConnector inbound webhook), 16 Oct 2026
       Every sign-up and every change to a member's homes is POSTed straight to the sales
       team's CRM, in BOTH phases: before launch the list is the waitlist, after launch the
       same list is the buyer's favourites (the bar's heart, the pins). The Webflow form can't
       carry this after launch - section 09 is the reservation then - so it goes direct.
       Memberstack stays the store; this is a notification and never blocks the visitor.
       The URL can be overridden (or set to "off") on .sd2_page with data-sd2-crm-hook.
       Only real changes are sent: a page load, a sign-in or a save that changed nothing
       sends nothing. Staging posts too, marked environment "staging" so the CRM can drop it. */
    var CRM_HOOK = (PAGE.getAttribute("data-sd2-crm-hook") ||
      "https://services.leadconnectorhq.com/hooks/QWZfk9PoAASowAZLLdv3/webhook-trigger/c35720c6-9624-4db1-8456-b398fdf6e91a").trim();
    /* 21 Oct 2026, launch day: a sign-up (the gate in front of pricing and availability)
       goes to its own Property Funnels workflow; home changes and contact edits stay on
       CRM_HOOK. 11 Nov 2026 (Daniel): every sign-up, in either phase, goes to the sign-up
       workflow .../ClbpaesyJnBed5JMf16Y - the same one the Napier interest form and the
       Sanford Waitlist form post to. (c6b5cbc3... is now the reservation workflow, used by
       Xano fn 209.) Override (or "off") with data-sd2-crm-signup-hook on .sd2_page. */
    var CRM_SIGNUP_HOOK = (PAGE.getAttribute("data-sd2-crm-signup-hook") ||
      "https://services.leadconnectorhq.com/hooks/QWZfk9PoAASowAZLLdv3/webhook-trigger/ClbpaesyJnBed5JMf16Y").trim();
    function crmSnap() {
      var cf = ST.member && ST.member.customFields ? ST.member.customFields : {};
      return { onList: ST.onList, homes: ST.homes.slice(), phone: cf["mobile-number"] || "",
               first: cf["first-name"] || "", last: cf["last-name"] || "" };
    }
    function crmPush(before) {
      if (!ST.member || !ST.onList || !w.fetch) { return; }
      var now = crmSnap(), m = ST.member, cf = m.customFields || {};
      var added = now.homes.filter(function (n) { return before.homes.indexOf(n) < 0; });
      var removed = before.homes.filter(function (n) { return now.homes.indexOf(n) < 0; });
      var signup = !before.onList;
      var contact = before.phone !== now.phone || before.first !== now.first || before.last !== now.last;
      if (!signup && !added.length && !removed.length && !contact) { return; }
      var hook = signup ? CRM_SIGNUP_HOOK : CRM_HOOK;
      if (!hook || /^off$/i.test(hook)) { return; }
      var body = {
        event: signup ? "signup" : (added.length || removed.length ? "homes_updated" : "contact_updated"),
        development: "Sanford Heart",
        list: LIVE ? "favourites" : "waitlist",
        phase: LIVE ? "live" : "prelaunch",
        email: (m.auth && m.auth.email) || ST.email || "",
        phone: now.phone, first_name: now.first, last_name: now.last,
        homes: homesLabel(now.homes),
        homes_added: homesLabel(added),
        homes_removed: homesLabel(removed),
        joined: cf["waitlist-joined"] || "",
        member_id: m.id || "",
        page_url: String(w.location.href || "").split("#")[0],
        environment: STAGING ? "staging" : "production",
        sent_at: new Date().toISOString()
      };
      /* 2 Nov 2026 (Johan, via Daniel): every sign-up carries the CRM's lead fields by their
         form names - First-Name, Last-Name, Email, Contact-Number, Property - plus
         Form-Type "sign-up", so Property Funnels routes it like any other Heartland lead.
         The older snake_case keys stay alongside for the existing workflow mappings. */
      if (signup) {
        body["Form-Type"] = "sign-up";
        body["First-Name"] = now.first; body["Last-Name"] = now.last;
        body["Email"] = body.email; body["Contact-Number"] = now.phone;
        body["Property"] = "Sanford Heart";
      }
      /* The launch-day sign-up hook gets the same shape as the Sanford Waitlist form's Webflow
         webhook (triggerType + payload.data with the form's field names), so the Property
         Funnels workflow maps it exactly like the waitlist one. */
      if (hook === CRM_SIGNUP_HOOK) {
        var path = String(w.location.pathname || "");
        body = {
          triggerType: "form_submission",
          payload: {
            name: "Sanford Sign Up",
            siteId: d.documentElement.getAttribute("data-wf-site") || "",
            pageId: d.documentElement.getAttribute("data-wf-page") || "",
            publishedPath: path,
            pageUrl: body.page_url,
            submittedAt: body.sent_at,
            environment: body.environment,
            memberId: body.member_id,
            data: {
              "First-Name": now.first, "Last-Name": now.last, "Email": body.email,
              "Contact-Number": now.phone, "Property": "Sanford Heart", "Form-Type": "sign-up",
              "Message": "", "Waitlist Homes": body.homes
            }
          }
        };
      }
      try {
        w.fetch(hook, { method: "POST", headers: { "Content-Type": "application/json" },
                            body: JSON.stringify(body), keepalive: true, mode: "cors" })
          .then(function (r) { log("crm", body.event || body.triggerType, r && r.status); }, function (e) { log("crm failed", e && e.message); });
      } catch (e) { log("crm failed", e && e.message); }
    }

    // Signed-in member: make sure they're on the plan, then write the fields.
    function saveMember(extra) {
      var ms = ST.ms, chain = Promise.resolve(), before = crmSnap();
      if (!onPlan(ST.member) && MS_PLAN) {
        chain = chain.then(function () { return ms.addPlan({ planId: MS_PLAN }); })
          .catch(function (e) { log("addPlan", e && e.message); });
      }
      return chain.then(function () { return ms.updateMember({ customFields: memberFields(extra) }); })
        .then(function () { return ms.getCurrentMember(); })
        .then(function (r) { setMember(r && r.data); crmPush(before); return r && r.data; });
    }

    /* ---------------- the sign-up dialog */
    var auth = qs("[data-sd2-auth]");
    var lastFocus = null;
    function authErr(msg) {
      qsa("[data-sd2-auth-error]", auth).forEach(function (el) { el.textContent = msg || ""; el.style.display = msg ? "" : "none"; });
    }
    function step(name) {
      if (!auth) { return; }
      qsa("[data-sd2-auth-step]", auth).forEach(function (el) {
        el.style.display = el.getAttribute("data-sd2-auth-step") === name ? "" : "none";
      });
      authErr("");
      var f = qs("[data-sd2-auth-step=\"" + name + "\"] input:not([type=hidden])", auth);
      if (f) { setTimeout(function () { try { f.focus({ preventScroll: true }); } catch (e) { f.focus(); } }, 60); }
    }
    function paintAuthHomes() {
      qsa("[data-sd2-auth-homes]", auth).forEach(function (el) {
        el.textContent = ST.pendingHomes.length ? "Joining for " + homesLabel(ST.pendingHomes) : "";
        el.style.display = ST.pendingHomes.length ? "" : "none";
      });
    }
    /* 2 Nov 2026 (Daniel): a mobile number is required to sign up, so every new member carries
       one (Memberstack "mobile-number", the CRM's Contact-Number). "Already on the list? Sign
       in" ([data-sd2-signin]) hides the field - a returning member is only logging in - unless
       Memberstack doesn't know the email, which makes it a sign-up after all. A member who is
       signed in (another Heartland plan) but has no number is asked for it before joining. */
    function okPhone(v) { return /^\+?\d{9,15}$/.test(String(v || "").replace(/[\s().\-]/g, "")); }
    function hasPhone(m) { return !!(m && m.customFields && okPhone(m.customFields["mobile-number"])); }
    function phoneErr(v) { return v ? "That mobile number doesn't look right." : "Enter your mobile number."; }
    function memberEmail() { return (ST.member && ST.member.auth && ST.member.auth.email) || ""; }
    function paintAuthPhone() {
      qsa("[data-sd2-auth-form=email] input[type=tel]", auth).forEach(function (ph) {
        ph.setAttribute("placeholder", "Mobile number");
        ph.setAttribute("aria-label", "Mobile number");
        ph.setAttribute("autocomplete", "tel");
        ph.setAttribute("inputmode", "tel");
        ph.required = !ST.signin;
        ph.style.display = ST.signin ? "none" : "";
      });
    }
    function openAuth(name, opts) {
      opts = opts || {};
      if (!auth) { return; }
      ST.pendingHomes = opts.homes || ST.pendingHomes || [];
      ST.after = opts.after || null;
      ST.signin = !!opts.signin;
      lastFocus = d.activeElement;
      paintAuthHomes();
      paintAuthPhone();
      var em1 = qs("[data-sd2-auth-form=email] input[type=email]", auth);
      if (em1 && opts.email) { em1.value = opts.email; }
      auth.classList.add("is-open");
      auth.setAttribute("aria-hidden", "false");
      html.classList.add("sd2-auth-open");
      step(name || "email");
    }
    function closeAuth() {
      if (!auth) { return; }
      auth.classList.remove("is-open");
      auth.setAttribute("aria-hidden", "true");
      html.classList.remove("sd2-auth-open");
      if (lastFocus && lastFocus.focus) { try { lastFocus.focus({ preventScroll: true }); } catch (e) {} }
    }
    function busy(btn, on_, label) {
      if (!btn) { return; }
      if (on_) { btn.setAttribute("data-label", btn.textContent); btn.textContent = label || "One moment…"; btn.disabled = true; }
      else { btn.textContent = btn.getAttribute("data-label") || btn.textContent; btn.disabled = false; }
    }

    function codeSentTo(email) {
      qsa("[data-sd2-auth-step=code] .sd2_auth_text", auth).forEach(function (el) {
        el.textContent = "We've sent a 6-digit code to " + email + ". It's valid for 10 minutes.";
      });
    }
    // Step 1: send the code. A new email gets a sign-up code; one Memberstack already knows
    // gets a login code instead, without the visitor having to know which they are.
    function sendCode(email) {
      var ms = ST.ms;
      if (!ms) { return Promise.reject({ message: "Sign-up is still loading. Try again in a moment." }); }
      ST.email = email;
      return ms.sendMemberSignupPasswordlessEmail({ email: email })
        .then(function () { ST.mode = "signup"; })
        .catch(function (err) {
          if (/already|in-use|exists/i.test((err && err.code || "") + " " + (err && err.message || ""))) {
            return ms.sendMemberLoginPasswordlessEmail({ email: email }).then(function () { ST.mode = "login"; });
          }
          throw err;
        });
    }
    // Step 2: verify, then join the plan and write the fields.
    function verify(code) {
      var ms = ST.ms, extra = { homes: ST.pendingHomes, phone: ST.phone, first: ST.first, last: ST.last };
      if (ST.mode === "signup") {
        var before = crmSnap();
        return ms.signupMemberPasswordless({
          email: ST.email, passwordlessToken: code,
          plans: MS_PLAN ? [{ planId: MS_PLAN }] : [],
          customFields: memberFields(extra)
        }).then(function (r) { setMember(r && r.data && (r.data.member || r.data)); return ms.getCurrentMember(); })
          .then(function (r) { setMember(r && r.data); crmPush(before); });
      }
      return ms.loginMemberPasswordless({ email: ST.email, passwordlessToken: code })
        .then(function (r) { setMember(r && r.data && (r.data.member || r.data)); return saveMember(extra); });
    }

    if (auth) {
      auth.setAttribute("aria-hidden", "true");
      // The dialog's <button>s are DOM elements, which carry no text in the Designer.
      var LABELS = { email: "Continue", code: "Verify & Continue" };
      qsa("[data-sd2-auth-form]", auth).forEach(function (f) {
        var b = qs("button[type=submit]", f);
        if (b && !text(b)) { b.textContent = b.getAttribute("data-label") || LABELS[f.getAttribute("data-sd2-auth-form")] || "Continue"; }
      });
      qsa("button[data-sd2-auth-close]", auth).forEach(function (b) { if (!text(b)) { b.textContent = "\u00d7"; } });
      qsa("[data-sd2-auth-close]", auth).forEach(function (b) { on(b, "click", function (e) { e.preventDefault(); closeAuth(); }); });
      on(d, "keydown", function (e) { if (e.key === "Escape" && auth.classList.contains("is-open")) { closeAuth(); } });
      qsa("[data-sd2-auth-back]", auth).forEach(function (b) { on(b, "click", function (e) { e.preventDefault(); step("email"); }); });
      qsa("[data-sd2-auth-resend]", auth).forEach(function (b) {
        on(b, "click", function (e) {
          e.preventDefault();
          if (!ST.email) { step("email"); return; }
          sendCode(ST.email).then(function () { authErr("A new code is on its way."); }).catch(function (err) { authErr(msError(err)); });
        });
      });
      qsa("[data-sd2-auth-go]", auth).forEach(function (b) {
        on(b, "click", function () { closeAuth(); });
      });
      var fEmail = qs("[data-sd2-auth-form=email]", auth), fCode = qs("[data-sd2-auth-form=code]", auth);
      on(fEmail, "submit", function (e) {
        e.preventDefault();
        var em = qs("input[type=email]", fEmail), ph = qs("input[type=tel]", fEmail), btn = qs("[type=submit]", fEmail);
        var email = em ? String(em.value || "").trim() : "";
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { authErr("Enter your email address."); if (em) { em.focus(); } return; }
        var phone = ph ? String(ph.value || "").trim() : "";
        if (!ST.signin && !okPhone(phone)) { authErr(phoneErr(phone)); if (ph) { ph.focus(); } return; }
        ST.phone = phone;
        // Already signed in as this email (joining from another Heartland plan, or adding the
        // missing number): no code needed, save and carry on.
        if (ST.member && memberEmail().toLowerCase() === email.toLowerCase()) {
          busy(btn, true, "Saving…");
          saveMember({ homes: ST.pendingHomes, phone: phone }).then(function () {
            var then = ST.after; ST.after = null;
            if (then) { closeAuth(); then(); return; }
            notifyTeam();
            step("done");
          }).catch(function (err) { authErr(msError(err)); })
            .then(function () { busy(btn, false); });
          return;
        }
        busy(btn, true, "Sending your code…");
        sendCode(email).then(function () {
          if (ST.signin && ST.mode === "signup" && !okPhone(ST.phone)) {
            // "Sign in" with an email Memberstack doesn't know: it's a sign-up, which needs a number.
            ST.signin = false;
            paintAuthPhone();
            authErr("There's no account for that email yet. Add your mobile number to sign up.");
            if (ph) { ph.focus(); }
            return;
          }
          codeSentTo(email);
          step("code");
        }).catch(function (err) { authErr(msError(err)); })
          .then(function () { busy(btn, false); });
      });
      on(fCode, "submit", function (e) {
        e.preventDefault();
        var inp = qs("input", fCode), btn = qs("[type=submit]", fCode);
        var code = inp ? String(inp.value || "").replace(/\D/g, "") : "";
        if (code.length !== 6) { authErr("Enter the 6-digit code from the email."); return; }
        busy(btn, true, "Checking…");
        verify(code).then(function () {
          if (inp) { inp.value = ""; }
          var then = ST.after; ST.after = null;
          if (then) { closeAuth(); then(); return; }
          notifyTeam();
          step("done");
        }).catch(function (err) { authErr(msError(err)); })
          .then(function () { busy(btn, false); });
      });
      // The code box: digits only, and submit itself on the sixth.
      var ci = fCode && qs("input", fCode);
      on(ci, "input", function () {
        var v = String(ci.value || "").replace(/\D/g, "").slice(0, 6);
        if (ci.value !== v) { ci.value = v; }
        if (v.length === 6 && fCode.requestSubmit) { fCode.requestSubmit(); }
      });
    }

    /* ---------------- CTAs anywhere: [data-sd2-waitlist] (optionally data-sd2-homes="2,5") */
    on(d, "click", function (e) {
      var a = e.target.closest && e.target.closest("[data-sd2-waitlist], [data-sd2-signin]");
      if (!a) { return; }
      var homes = homesFrom(a.getAttribute("data-sd2-homes") || "");
      if (ST.onList) {
        // Already on the list: a CTA just takes you to the form, where homes can be changed.
        if (homes.length) { e.preventDefault(); toggleHome(homes[0], true); }
        return;
      }
      e.preventDefault();
      if (ST.member && hasPhone(ST.member)) {   // signed in (another Heartland plan) but not on this list: one click
        saveMember({ homes: homes }).then(function () { notifyTeam(); openAuth("done"); });
        return;
      }
      if (ST.member) { openAuth("email", { homes: homes, email: memberEmail() }); return; }   // ...without a number: ask for it
      openAuth("email", { homes: homes, signin: a.hasAttribute("data-sd2-signin") });
    }, true);

    /* ---------------- a home's card: join / add / remove */
    function toggleHome(n, forceOn) {
      n = String(n);
      var has = ST.homes.indexOf(n) >= 0;
      if (has && forceOn) { return Promise.resolve(); }
      var list = has ? ST.homes.filter(function (x) { return x !== n; }) : ST.homes.concat([n]);
      return saveMember({ homes: list, replaceHomes: true });
    }
    function paintDetailCtas() {
      if (LIVE) { return; }
      UNITS.forEach(function (u) {
        var cta = u.detail && qs("[data-sd2-detail=cta]", u.detail);
        if (!cta) { return; }
        if (u.status !== "Available") { cta.style.display = "none"; return; }
        cta.style.display = "";
        var mine = ST.homes.indexOf(u.n) >= 0;
        cta.classList.toggle("is-on-list", mine);
        cta.textContent = !ST.onList ? "Join the Waitlist for Home " + u.n
          : mine ? "On Your Waitlist ✓" : "Add Home " + u.n + " to Your Waitlist";
        cta.setAttribute("href", "#sd2-reserve");
        cta.setAttribute("data-sd2-home", u.n);
      });
    }
    on(d, "click", function (e) {
      if (LIVE) { return; }
      var cta = e.target.closest && e.target.closest("[data-sd2-detail=cta][data-sd2-home]");
      if (!cta) { return; }
      e.preventDefault();
      var n = cta.getAttribute("data-sd2-home");
      if (!ST.onList) {
        if (ST.member && hasPhone(ST.member)) { saveMember({ homes: [n] }).then(function () { notifyTeam(); openAuth("done"); }); return; }
        openAuth("email", { homes: [n], email: memberEmail() });
        return;
      }
      busy(cta, true, "Saving…");
      toggleHome(n).then(function () {
        // The team works from the form submissions, so every change to a member's homes is
        // sent through section 09 too - not just the first join.
        chosen = ST.homes.slice();
        notifyTeam(true);
      }).catch(function (err) { log("toggle", err && err.message); })
        .then(function () { busy(cta, false); chosen = ST.homes.slice(); paintWaitlist(); });
    }, true);

    /* ---------------- section 09: the waitlist form */
    var form = qs("#reservation-form");
    var picker = qs("[data-sd2-wl-picker]");
    var chosen = [];
    function paintPicker() {
      if (LIVE || !picker || !UNITS.length) { return; }
      if (!picker.getAttribute("data-built")) {
        picker.setAttribute("data-built", "1");
        picker.innerHTML = "";
        var lab = d.createElement("div");
        lab.className = "sd2_wl_label";
        lab.textContent = "Homes you're interested in (optional)";
        picker.appendChild(lab);
        var row = d.createElement("div");
        row.className = "sd2_wl_chips";
        row.setAttribute("role", "group");
        row.setAttribute("aria-label", "Homes you're interested in");
        UNITS.filter(function (u) { return u.status === "Available"; }).forEach(function (u) {
          var b = d.createElement("button");
          b.type = "button";
          b.className = "sd2_wl_chip";
          b.setAttribute("data-home", u.n);
          b.setAttribute("aria-pressed", "false");
          b.textContent = "Home " + u.n + " · Type " + u.letter;
          on(b, "click", function () {
            var i = chosen.indexOf(u.n);
            if (i >= 0) { chosen.splice(i, 1); } else { chosen.push(u.n); }
            paintPicker();
          });
          row.appendChild(b);
        });
        picker.appendChild(row);
      }
      qsa(".sd2_wl_chip", picker).forEach(function (b) {
        var onIt = chosen.indexOf(b.getAttribute("data-home")) >= 0;
        b.classList.toggle("is-active", onIt);
        b.setAttribute("aria-pressed", onIt ? "true" : "false");
      });
      var hid = form && qs("input[name=\"Waitlist Homes\"], #sd2-unit-id", form);
      if (hid) { hid.value = homesLabel(chosen.slice().sort(function (a, b) { return a - b; })); }
      qsa("[data-sd2-wl=homes]").forEach(function (el) { el.textContent = chosen.length ? homesLabel(chosen) : "Any home"; });
    }
    function field(id) { return d.getElementById(id); }
    function prepForm() {
      if (!form) { return; }
      // Webflow focuses the success / error message after a submit - without preventScroll,
      // so the page glides down to section 09. That is right for someone typing in the form
      // and wrong for a sign-up finished anywhere else (the background team notification).
      // Keep the focus (for screen readers), drop the scroll.
      var wrap = form.closest(".w-form") || form.parentNode;
      qsa(".w-form-done, .w-form-fail", wrap).forEach(function (el) {
        if (!el.hasAttribute("tabindex")) { el.setAttribute("tabindex", "-1"); }
        el.focus = function () { try { HTMLElement.prototype.focus.call(el, { preventScroll: true }); } catch (e) {} };
      });
      form.setAttribute("data-name", "Sanford Waitlist");
      form.setAttribute("name", "sanford-waitlist");
      // Email and mobile are required to join (the mobile is checked by the submit handler,
      // not by "required", so a background notifyTeam() for an older member never stalls).
      [["sd2-first-name", "First name (optional)"], ["sd2-last-name", "Last name (optional)"],
       ["sd2-contact-number", "Mobile number"], ["sd2-message", "Anything we should know? (optional)"]].forEach(function (x) {
        var el = field(x[0]);
        if (el) { el.removeAttribute("required"); el.setAttribute("placeholder", x[1]); }
      });
      var em = field("sd2-email");
      if (em) { em.setAttribute("placeholder", "Email address"); em.setAttribute("autocomplete", "email"); }
      var ph = field("sd2-contact-number");
      if (ph) { ph.setAttribute("autocomplete", "tel"); }
      var hid = field("sd2-unit-id");
      if (hid) { hid.setAttribute("name", "Waitlist Homes"); hid.setAttribute("data-name", "Waitlist Homes"); }
      var sub = qs("input[type=submit]", form);
      if (sub) { sub.value = "Join the Waitlist"; sub.setAttribute("data-wait", "Adding you to the list…"); }
      var note = qs("[data-sd2-selected=note]", form);
      if (note) { note.textContent = "No password, no payment. We'll email you a 6-digit code to confirm it's you."; }
    }
    /* Signed in: a Sign Out button in the nav (shown by html.sd2-signed-in). */
    (function navOut() {
      var menu = qs("[data-sd2-nav] .sd2_nav_menu");
      if (!menu) { return; }
      var b = d.createElement("button");
      b.type = "button"; b.className = "sd2_nav_out"; b.textContent = "Sign Out";
      menu.appendChild(b);
      on(b, "click", function () {
        if (!ST.ms || b.disabled) { return; }
        b.disabled = true; b.textContent = "Signing out\u2026";
        var bye = function () { w.location.reload(); };
        try { ST.ms.logout().then(bye, bye); } catch (e) { bye(); }
      });
    })();
    /* On the waitlist: the contact fields give way to one personal line, the home chips and
       the update button. "Edit details" brings the fields back (pre-filled) to change them. */
    var me = null;
    function paintMe() {
      if (!form) { return; }
      var m = ST.member, onIt = !!(m && ST.onList);
      form.classList.toggle("is-member", onIt);
      var em = field("sd2-email");
      if (em) { em.readOnly = onIt; }
      if (!onIt) { form.classList.remove("is-editing"); if (me) { me.style.display = "none"; } return; }
      if (!me) {
        me = d.createElement("div"); me.className = "sd2_wl_me";
        me.innerHTML = '<p class="sd2_wl_hello"></p><p class="sd2_wl_sub"></p><button type="button" class="sd2_wl_edit"></button>';
        form.insertBefore(me, form.firstChild);
        on(qs(".sd2_wl_edit", me), "click", function () {
          var open = form.classList.toggle("is-editing");
          paintMe();
          if (open) { var f = field("sd2-first-name"); if (f) { try { f.focus({ preventScroll: true }); } catch (e) { f.focus(); } } }
        });
      }
      me.style.display = "";
      var cf = m.customFields || {}, first = String(cf["first-name"] || "").trim();
      var email = (m.auth && m.auth.email) || "";
      var editing = form.classList.contains("is-editing");
      qs(".sd2_wl_hello", me).textContent = first ? "Welcome back, " + first + "." : "Welcome back.";
      qs(".sd2_wl_sub", me).textContent = "You\u2019re on the waitlist" + (email ? " as " + email : "") + ".";
      var eb = qs(".sd2_wl_edit", me);
      eb.textContent = editing ? "Hide details" : "Edit details";
      eb.setAttribute("aria-expanded", editing ? "true" : "false");
    }
    function paintWaitlist() {
      if (LIVE) { paintLive(); return; }
      paintDetailCtas();
      if (form) {
        var em = field("sd2-email"), ph = field("sd2-contact-number"), fn = field("sd2-first-name"), ln = field("sd2-last-name");
        var m = ST.member;
        if (m && m.auth && em && !em.value) { em.value = m.auth.email || ""; }
        if (m && m.customFields) {
          if (ph && !ph.value && m.customFields["mobile-number"]) { ph.value = m.customFields["mobile-number"]; }
          if (fn && !fn.value && m.customFields["first-name"]) { fn.value = m.customFields["first-name"]; }
          if (ln && !ln.value && m.customFields["last-name"]) { ln.value = m.customFields["last-name"]; }
        }
        if (ST.onList && !form.getAttribute("data-seeded")) { form.setAttribute("data-seeded", "1"); chosen = ST.homes.slice(); }
        var note = qs("[data-sd2-selected=note]", form);
        if (note && ST.onList) { note.textContent = "You're on the list. Change your homes any time and update."; }
        var sub = qs("input[type=submit]", form);
        if (sub) { sub.value = ST.onList ? "Update My Waitlist" : "Join the Waitlist"; }
        paintMe();
      }
      paintPicker();
      qsa(".sd2_bar_cta, .sd2_nav_cta").forEach(function (a) { a.textContent = ST.onList ? "My Waitlist" : "Join the Waitlist"; });
      qsa("[data-sd2-wl=status]").forEach(function (el) {
        el.textContent = ST.onList ? (ST.homes.length ? "On the list · " + homesLabel(ST.homes) : "On the list") : "Not yet";
      });
    }

    // Hand the (already Memberstack-saved) submission to Webflow's own form handler.
    function nativeSubmit() {
      if (!form) { return; }
      var dt = qs("[data-sd2-done-title]");
      if (dt && ST.onList && form.getAttribute("data-notified")) { dt.textContent = "Your waitlist is updated."; }
      ST.pass = true;
      if (form.requestSubmit) { form.requestSubmit(); } else { form.submit(); }
    }
    // A join from outside section 09 still reaches the team: fill the form and send it.
    // force: send again even if this visit already notified (a home added or removed later).
    function notifyTeam(force) {
      // After launch section 09 is the reservation form - sign-ups and favourites live in
      // Memberstack, and reach the team through crmPush() (Property Funnels) instead.
      if (LIVE) { return; }
      if (!form || (!force && form.getAttribute("data-notified"))) { return; }
      form.setAttribute("data-notified", "1");
      var m = ST.member || {};
      var em = field("sd2-email"), ph = field("sd2-contact-number");
      if (em) { em.value = (m.auth && m.auth.email) || ST.email || em.value; }
      if (ph && !ph.value) { ph.value = ST.phone || (m.customFields && m.customFields["mobile-number"]) || ""; }
      chosen = ST.homes.slice();
      paintPicker();
      nativeSubmit();
    }

    // Capture on window runs before anything on document (heartland-reserve.js listens
    // there) and before Webflow's own handler on the form.
    w.addEventListener("submit", function (e) {
      if (!form || e.target !== form) { return; }
      if (LIVE) {
        // A reservation is for registered buyers: sign up first, then the same submit goes
        // on to heartland-reserve.js untouched.
        if (ST.onList || ST.pass || !GATED) { ST.pass = false; return; }
        e.preventDefault();
        e.stopImmediatePropagation();
        var em0 = field("sd2-email");
        var email0 = em0 ? String(em0.value || "").trim() : "";
        var again = function () { ST.pass = true; if (form.requestSubmit) { form.requestSubmit(); } else { form.submit(); } };
        // The reservation form requires a mobile: a sign-up made from it carries that number.
        ST.phone = String((field("sd2-contact-number") || {}).value || "").trim();
        ST.first = String((field("sd2-first-name") || {}).value || "").trim();
        ST.last = String((field("sd2-last-name") || {}).value || "").trim();
        if (ST.member) { saveMember(hasPhone(ST.member) ? {} : { phone: ST.phone }).then(again); return; }
        if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email0)) {
          sendCode(email0).then(function () { codeSentTo(email0); openAuth("code", { after: again }); })
            .catch(function (err) { alertForm(msError(err)); });
        } else { openAuth("email", { after: again }); }
        return;
      }
      if (ST.pass) { ST.pass = false; form.setAttribute("data-notified", "1"); return; }   // second pass: Webflow's turn
      e.preventDefault();
      e.stopImmediatePropagation();
      if (ST.busy) { return; }
      var em = field("sd2-email");
      var email = em ? String(em.value || "").trim() : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { if (em && em.reportValidity) { em.reportValidity(); } return; }
      var extra = { homes: chosen.slice(), replaceHomes: ST.onList, phone: String((field("sd2-contact-number") || {}).value || "").trim(),
                    first: String((field("sd2-first-name") || {}).value || "").trim(), last: String((field("sd2-last-name") || {}).value || "").trim() };
      var sub = qs("input[type=submit]", form);
      ST.busy = true;
      if (sub) { sub.setAttribute("data-was", sub.value); sub.value = "One moment…"; }
      function done() { ST.busy = false; if (sub) { sub.value = sub.getAttribute("data-was") || sub.value; } }
      var mine = ST.member && ST.member.auth && String(ST.member.auth.email || "").toLowerCase() === email.toLowerCase();
      if (!(mine && hasPhone(ST.member)) && !okPhone(extra.phone)) {
        var ph1 = field("sd2-contact-number");
        done();
        alertForm(phoneErr(extra.phone));
        if (ph1) { try { ph1.focus({ preventScroll: true }); } catch (e1) { ph1.focus(); } }
        return;
      }
      if (mine) {
        saveMember(extra).then(function () { done(); nativeSubmit(); }).catch(function (err) { done(); alertForm(msError(err)); });
        return;
      }
      // Not signed in (or a different email): confirm the email first, then come back here.
      ST.phone = extra.phone; ST.first = extra.first; ST.last = extra.last; ST.pendingHomes = extra.homes;
      sendCode(email).then(function () {
        done();
        codeSentTo(email);
        openAuth("code", { homes: extra.homes, after: function () { nativeSubmit(); } });
      }).catch(function (err) { done(); alertForm(msError(err)); });
    }, true);
    function alertForm(msg) {
      var note = form && qs("[data-sd2-selected=note]", form);
      if (note) { note.textContent = msg; note.classList.add("is-error"); setTimeout(function () { note.classList.remove("is-error"); }, 6000); }
    }

    /* ---------------- live copy: the Designer holds the pre-launch words; these are the live
       ones. [selector, text, href]. An element's own data-sd2-live-text / data-sd2-live-href
       win over this table, so copy can move to the Designer one element at a time. */
    var LIVE_COPY = [
      [".sd2_hero [data-sd2-waitlist], .sd2_hero_actions [data-sd2-waitlist]", "View Availability", "#sd2-select"],
      ["a.sd2_inline-link[href=\"#sd2-reserve\"]", "Reserve first", "#sd2-reserve"],
      [".sd2_footer_link[data-sd2-waitlist], .sd2_footer_link[href=\"#sd2-reserve\"]", "Reserve a home", "#sd2-reserve"],
      [".sd2_gate .sd2_eyebrow", "Registered buyers"],
      [".sd2_gate_text", "Availability and pricing are open to registered buyers. Signing up takes a minute: your email, and a 6-digit confirmation code. No password or payment required."],
      [".sd2_gate [data-sd2-waitlist]", "Sign Up to View"],
      [".sd2_gate_link", "Already registered? Sign in"],
      ["#sd2-reserve .sd2_display", "R3 000 holds a home for 7 days."],
      [".sd2_reserve_lead", "Fully refundable. We'll send the plans, the finishes schedule and a payment reference within the hour."],
      [".sd2_form_done .sd2_eyebrow", "Reservation received"],
      ["[data-sd2-done-title]", "Your home is on hold."],
      [".sd2_form_done_text", "We'll send the plans, the finishes schedule and a payment reference within the hour."],
      [".sd2_soon_text", "Walk through Type A and Type B in 3D, on desktop, phone or headset. Registered buyers hear first when the tours go live."],
      ["[data-sd2-auth-step=email] .sd2_eyebrow", "Registered buyers"],
      ["[data-sd2-auth-step=email] .sd2_auth_title", "See every home."],
      ["[data-sd2-auth-step=email] .sd2_auth_text", "Sign up to see availability and pricing for every home at Sanford Heart, and reserve yours."],
      ["[data-sd2-auth-step=done] .sd2_eyebrow", "You're registered"],
      ["[data-sd2-auth-step=done] .sd2_auth_text", "Availability and pricing are unlocked. Choose your home and reserve it when you're ready."]
    ];
    function liveCopy() {
      LIVE_COPY.forEach(function (r) {
        qsa(r[0]).forEach(function (el) {
          if (el.getAttribute("data-sd2-live-done")) { return; }
          el.setAttribute("data-sd2-live-done", "1");
          el.textContent = el.getAttribute("data-sd2-live-text") || r[1];
          var href = el.getAttribute("data-sd2-live-href") || r[2];
          if (href) { el.setAttribute("href", href); el.removeAttribute("data-sd2-waitlist"); }
        });
      });
      qsa("[data-sd2-live-text]:not([data-sd2-live-done])").forEach(function (el) {
        el.textContent = el.getAttribute("data-sd2-live-text");
        if (el.getAttribute("data-sd2-live-href")) { el.setAttribute("href", el.getAttribute("data-sd2-live-href")); el.removeAttribute("data-sd2-waitlist"); }
      });
      // Section 09's summary goes back to the selected home: keep the eyebrow's number.
      qsa("#sd2-reserve .sd2_eyebrow").forEach(function (el) {
        if (!el.closest(".sd2_form_done")) { el.textContent = el.textContent.replace(/\s*[\u2014\u00b7].*$/, " \u00b7 Reserve"); }
      });
      var keys = { homes: ["Selected", "home-type"], from: ["Price", "price"] };
      qsa("#sd2-reserve [data-sd2-wl]").forEach(function (v) {
        var k = keys[v.getAttribute("data-sd2-wl")];
        if (!k) { return; }
        var key = v.parentNode && qs(".sd2_reserve_key", v.parentNode);
        if (key) { key.textContent = k[0]; }
        v.removeAttribute("data-sd2-wl");
        v.setAttribute("data-sd2-selected", k[1]);
      });
      qsa("#sd2-reserve [data-sd2-launch-label]").forEach(function (v) {
        var key = v.parentNode && qs(".sd2_reserve_key", v.parentNode);
        if (key) { key.textContent = "Reference"; }
        v.removeAttribute("data-sd2-launch-label");
        v.setAttribute("data-sd2-selected", "ref");
      });
      if (picker) { picker.style.display = "none"; }
      var sub = form && qs("input[type=submit]", form);
      if (sub && /wait/i.test(sub.value)) { sub.value = "Reserve this home"; }
    }
    // Live CTAs: members go straight to reserving; everyone else is sent to sign up.
    function paintLive() {
      qsa(".sd2_nav_cta, .sd2_bar_cta").forEach(function (a) {
        if (ST.onList || !GATED) {
          a.textContent = a.classList.contains("sd2_bar_cta") ? "Reserve" : "Reserve a Home";
          a.setAttribute("href", "#sd2-reserve");
          a.removeAttribute("data-sd2-waitlist");
        } else {
          a.textContent = "Sign Up to View";
          a.setAttribute("href", "#sd2-select");
          a.setAttribute("data-sd2-waitlist", "");
        }
      });
      if (form) {
        var em = field("sd2-email"), ph = field("sd2-contact-number"), fn = field("sd2-first-name"), ln = field("sd2-last-name");
        var m = ST.member;
        if (m && m.auth && em && !em.value) { em.value = m.auth.email || ""; }
        if (m && m.customFields) {
          if (ph && !ph.value && m.customFields["mobile-number"]) { ph.value = m.customFields["mobile-number"]; }
          if (fn && !fn.value && m.customFields["first-name"]) { fn.value = m.customFields["first-name"]; }
          if (ln && !ln.value && m.customFields["last-name"]) { ln.value = m.customFields["last-name"]; }
        }
      }
    }

    /* Section 09 says which homes you have picked, but the picking happens on the masterplan -
       so the copy carries a way back to it. */
    function planLink() {
      var copy = qs("#sd2-reserve .sd2_reserve_copy");
      var lead = qs("#sd2-reserve .sd2_reserve_lead");
      if (!copy || qs(".sd2_wl_plan", copy)) { return; }
      var row = d.createElement("p");
      row.className = "sd2_wl_plan";
      row.setAttribute("style", "margin:-.75rem 0 1.75rem");
      var a = d.createElement("a");
      a.className = "sd2_form_done_link";
      a.href = "#sd2-select";
      a.textContent = LIVE ? "Choose your home on the masterplan \u2192" : "Add homes from the masterplan \u2192";
      row.appendChild(a);
      if (lead && lead.parentNode === copy) { copy.insertBefore(row, lead.nextSibling); } else { copy.appendChild(row); }
    }

    /* ---------------- boot */
    planLink();
    if (LIVE) { liveCopy(); paintSelected(); } else {
      prepForm();
      // Every "join" on the page opens the same flow, whatever the Designer called it.
      qsa(".sd2_bar_cta, a.sd2_inline-link[href=\"#sd2-reserve\"], .sd2_footer_link[href=\"#sd2-reserve\"]").forEach(function (a) {
        if (/wait/i.test(text(a))) { a.setAttribute("data-sd2-waitlist", ""); }
      });
    }
    d.addEventListener("sd2:catalogue", function () { paintPrices(); paintWaitlist(); });
    whenMs(function (ms) {
      if (!ms) { html.classList.add("sd2-auth-known"); return; }
      ms.getCurrentMember().then(function (r) { setMember(r && r.data); }).catch(function () { setMember(null); });
      if (ms.onAuthChange) { ms.onAuthChange(function (m) { setMember(m && (m.data || m)); }); }
    });
    /* The single way anything else on the page changes the list (the bar's heart uses it):
       saves to Memberstack, keeps the section 09 form in step and tells the team. */
    w.SD2_WAITLIST = {
      state: ST, open: openAuth, close: closeAuth,
      homes: function () { return ST.homes.slice(); },
      signedIn: function () { return !!ST.member; },
      toggle: function (n) {
        n = String(n);
        if (!ST.member) { openAuth("email", { homes: [n] }); return Promise.resolve(false); }
        return (ST.onList ? toggleHome(n) : saveMember({ homes: [n] })).then(function () {
          chosen = ST.homes.slice();
          notifyTeam(true);
          paintWaitlist();
          return ST.homes.indexOf(n) >= 0;
        }).catch(function (err) { log("toggle", err && err.message); return null; });
      }
    };
  })();

  /* ----------------------------------------------------------- 16. points of interest modal
     Section 06 lists the six key places; "See All Points of Interest" opens [data-sd2-poi], a
     native Webflow block holding the full list. Open/close only - the content lives in the
     Designer. Delegated in the CAPTURE phase (see nativeAnchors: in-page links stop
     propagation in the bubble phase). */
  (function poi() {
    var modal = qs("[data-sd2-poi]");
    if (!modal) { return; }
    var html = d.documentElement, last = null;
    function open(from) {
      last = from || d.activeElement;
      modal.classList.add("is-open");
      html.classList.add("sd2-poi-open");
      var c = qs("a[data-sd2-poi-close]", modal);
      if (c) { setTimeout(function () { try { c.focus({ preventScroll: true }); } catch (e) {} }, 60); }
    }
    function close() {
      if (!modal.classList.contains("is-open")) { return; }
      modal.classList.remove("is-open");
      html.classList.remove("sd2-poi-open");
      if (last && last.focus) { try { last.focus({ preventScroll: true }); } catch (e) {} }
    }
    on(d, "click", function (e) {
      var t = e.target.closest && e.target.closest("[data-sd2-poi-open], [data-sd2-poi-close]");
      if (!t) { return; }
      e.preventDefault();
      e.stopPropagation();
      if (t.hasAttribute("data-sd2-poi-open")) { open(t); } else { close(); }
    }, true);
    on(d, "keydown", function (e) { if (e.key === "Escape") { close(); } });
    w.SD2_POI = { open: open, close: close };
  })();

  /* ----------------------------------------------------------- 16b. the lift: video lightbox (7 Oct)
     Designer elements only: [data-sd2-lift-open] (the "Watch the lift" button in #sd2-lift)
     and the dialog [data-sd2-lift-lb] > .sd2_lift_lb_backdrop[data-sd2-lift-close] +
     .sd2_lift_lb_frame > video[data-sd2-lift-video] (data-src-desktop / data-src-mobile,
     poster, controls) + a.sd2_lift_lb_close[data-sd2-lift-close]. Webflow's own Lightbox only
     embeds YouTube/Vimeo, so the self-hosted R2 mp4 needs this. Opening picks the source for
     the viewport, loads it once and plays; closing pauses. Open state is .is-open (head CSS)
     plus html.sd2-lb-open for the scroll lock. Capture phase, same reason as poi(). */
  (function lift() {
    var lb = qs("[data-sd2-lift-lb]");
    if (!lb) { return; }
    var html = d.documentElement, video = qs("[data-sd2-lift-video]", lb), last = null;
    function src() {
      var ds = video ? video.dataset : {};
      return w.matchMedia("(max-width: 767px)").matches ? (ds.srcMobile || ds.srcDesktop) : (ds.srcDesktop || ds.srcMobile);
    }
    function open(from) {
      last = from || d.activeElement;
      lb.classList.add("is-open");
      html.classList.add("sd2-lb-open");
      if (video) {
        var s = src();
        if (s && video.getAttribute("src") !== s) { video.setAttribute("src", s); video.load(); }
        var p = video.play();
        if (p && p.catch) { p.catch(function () {}); }
      }
      var c = qs("a[data-sd2-lift-close]", lb);
      if (c) { setTimeout(function () { try { c.focus({ preventScroll: true }); } catch (e) {} }, 60); }
    }
    function close() {
      if (!lb.classList.contains("is-open")) { return; }
      lb.classList.remove("is-open");
      html.classList.remove("sd2-lb-open");
      if (video) { try { video.pause(); } catch (e) {} }
      if (last && last.focus) { try { last.focus({ preventScroll: true }); } catch (e) {} }
    }
    on(d, "click", function (e) {
      var t = e.target.closest && e.target.closest("[data-sd2-lift-open], [data-sd2-lift-close]");
      if (!t) { return; }
      e.preventDefault();
      e.stopPropagation();
      if (t.hasAttribute("data-sd2-lift-open")) { open(t); } else { close(); }
    }, true);
    on(d, "keydown", function (e) { if (e.key === "Escape") { close(); } });
    w.SD2_LIFT = { open: open, close: close };
  })();

  /* ----------------------------------------------------------- 17. favourites (floating bar)
     The heart in the sticky bar adds the home selected on the plan TO THE WAITLIST - the same
     list the home cards' buttons and the section 09 form work on ("waitlist-homes" on the
     member). The count beside it opens that list (tap one to select it, x to remove it).
     It keeps no list of its own: everything goes through SD2_WAITLIST, so the heart, the card
     button, the hearts on the pins and the form can never disagree. Hidden when signed out. */
  (function favourites() {
    var bar = qs("[data-sd2-bar]");
    if (!bar) { return; }
    var ms = null, member = null, favs = [];
    function WL() { return w.SD2_WAITLIST || null; }
    var HEART = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 20.3s-7.4-4.5-9.2-9C1.5 8 3.4 4.6 6.9 4.6c2.1 0 3.6 1.2 4.3 2.4l.8 1.3.8-1.3c.7-1.2 2.2-2.4 4.3-2.4 3.5 0 5.4 3.4 4.1 6.7-1.8 4.5-9.2 9-9.2 9z"/></svg>';
    function mk(tag, cl, txt) { var e = d.createElement(tag); e.className = cl; if (txt) { e.textContent = txt; } return e; }
    var wrap = mk("div", "sd2_bar_favs");
    var btn = mk("button", "sd2_fav_btn"); btn.type = "button"; btn.innerHTML = HEART;
    var count = mk("button", "sd2_fav_count"); count.type = "button"; count.hidden = true;
    count.setAttribute("aria-haspopup", "true"); count.setAttribute("aria-expanded", "false");
    var pop = mk("div", "sd2_fav_pop"); pop.setAttribute("role", "menu");
    wrap.appendChild(btn); wrap.appendChild(count); wrap.appendChild(pop);
    var cta = qs(".sd2_bar_cta", bar);
    if (cta) { cta.parentNode.insertBefore(wrap, cta); } else { bar.appendChild(wrap); }

    function nums(v) { var seen = {}; return (String(v || "").match(/\d+/g) || []).filter(function (n) { n = String(+n); if (seen[n]) { return false; } seen[n] = 1; return true; }).map(function (n) { return String(+n); }); }
    function units() { return (w.SD2 && w.SD2.units()) || []; }
    function unitN(n) { return units().filter(function (u) { return String(u.n) === String(n); })[0]; }
    function current() { var s = w.SD2 && w.SD2.state.selected; return s ? units().filter(function (u) { return u.slug === s; })[0] : null; }

    function paint() {
      var u = current(), isOn = !!(u && favs.indexOf(String(u.n)) >= 0);
      btn.classList.toggle("is-on", isOn);
      btn.setAttribute("aria-pressed", isOn ? "true" : "false");
      btn.setAttribute("aria-label", u ? (isOn ? "Remove Home " + u.n + " from your waitlist" : "Add Home " + u.n + " to your waitlist") : "Select a home to add it");
      btn.disabled = !u;
      count.hidden = !favs.length;
      count.textContent = favs.length ? String(favs.length) : "";
      count.setAttribute("aria-label", favs.length + (favs.length === 1 ? " home" : " homes") + " on your waitlist");
      pop.innerHTML = "";
      pop.appendChild(mk("p", "sd2_fav_pop_title", "Your waitlist"));
      favs.forEach(function (n) {
        var fu = unitN(n);
        var row = mk("div", "sd2_fav_row");
        var item = mk("button", "sd2_fav_item", "Home " + n); item.type = "button"; item.setAttribute("role", "menuitem");
        if (fu) { item.appendChild(mk("span", "", "Type " + fu.letter + " · " + fu.status)); }
        on(item, "click", function () {
          closePop();
          if (fu && w.SD2) { w.SD2.pick(fu.slug, false); }
          var sel = d.getElementById("sd2-select"); if (sel) { sel.scrollIntoView({ behavior: "smooth", block: "start" }); }
        });
        var x = mk("button", "sd2_fav_x", "×"); x.type = "button"; x.setAttribute("aria-label", "Remove Home " + n);
        on(x, "click", function (e) { e.stopPropagation(); toggle(n); });
        row.appendChild(item); row.appendChild(x); pop.appendChild(row);
      });
      if (!favs.length) { closePop(); }
      // The same heart marks each saved home on the masterplan pin and its strip card.
      units().forEach(function (fu) {
        var fav = favs.indexOf(String(fu.n)) >= 0;
        [fu.pin, fu.strip && qs(".sd2_strip_btn", fu.strip)].forEach(function (host) {
          if (!host) { return; }
          var m = qs(".sd2_fav_mark", host);
          if (!m && fav) { m = mk("span", "sd2_fav_mark"); m.setAttribute("aria-hidden", "true"); m.innerHTML = HEART; host.appendChild(m); }
          host.classList.toggle("is-fav", fav);
          if (fav) { host.setAttribute("title", "On your waitlist"); } else { host.removeAttribute("title"); }
        });
      });
    }
    // Optimistic paint, then the waitlist module's answer is the truth (it re-reads the member
    // and fires sd2:member, which repaints this with whatever actually saved).
    function toggle(n) {
      n = String(n);
      var wl = WL();
      if (!wl) { return; }
      var prev = favs.slice(), i = favs.indexOf(n);
      if (i >= 0) { favs.splice(i, 1); } else { favs.push(n); favs.sort(function (a, b) { return a - b; }); }
      paint();
      wl.toggle(n).then(function (ok) {
        if (ok === null) { favs = prev; paint(); return; }
        favs = wl.homes(); paint();
      });
    }
    function openPop() { if (!favs.length) { return; } pop.classList.add("is-open"); count.setAttribute("aria-expanded", "true"); }
    function closePop() { pop.classList.remove("is-open"); count.setAttribute("aria-expanded", "false"); }

    on(btn, "click", function () {
      var u = current(); if (!u) { return; }
      if (!member) { if (WL()) { WL().open("email", { homes: [String(u.n)] }); } return; }
      var adding = favs.indexOf(String(u.n)) < 0;
      toggle(u.n);
      if (adding) { btn.classList.remove("is-pop"); void btn.offsetWidth; btn.classList.add("is-pop"); }
    });
    on(count, "click", function () { if (pop.classList.contains("is-open")) { closePop(); } else { openPop(); } });
    on(d, "click", function (e) { if (!wrap.contains(e.target)) { closePop(); } }, true);
    on(d, "keydown", function (e) { if (e.key === "Escape") { closePop(); } });

    function setM(m) {
      member = m || null;
      var wl = WL();
      favs = !member ? [] : (wl ? wl.homes() : nums(m && m.customFields && m.customFields["waitlist-homes"]));
      paint();
    }
    d.addEventListener("sd2:selected", paint);
    d.addEventListener("sd2:catalogue", paint);
    d.addEventListener("sd2:member", function (e) { setM(e.detail); });
    (function poll(t0) {
      if (w.$memberstackDom) {
        ms = w.$memberstackDom;
        ms.getCurrentMember().then(function (r) { setM(r && r.data); }).catch(function () { setM(null); });
        if (!GATED && ms.onAuthChange) { ms.onAuthChange(function (m) { setM(m && (m.data || m)); }); }
        return;
      }
      if (Date.now() - t0 < 15000) { setTimeout(function () { poll(t0); }, 150); }
    })(Date.now());
    paint();
  })();

  /* ----------------------------------------------------------- 18. feature icons (home cards)
     Each .sd2_feature gets a line icon chosen from its text (bed, bath, garden, patio, garage,
     pool, study, solar). The Designer's check icon stays as the fallback for anything else. */
  (function featureIcons() {
    var P = {
      bed: '<path d="M3 18v-6.5A1.5 1.5 0 0 1 4.5 10h15a1.5 1.5 0 0 1 1.5 1.5V18M3 15h18M6 10V7.5A1.5 1.5 0 0 1 7.5 6h9A1.5 1.5 0 0 1 18 7.5V10M3 18v2M21 18v2"/>',
      bath: '<path d="M3.5 12h17v1.5a5.5 5.5 0 0 1-5.5 5.5H9a5.5 5.5 0 0 1-5.5-5.5V12zM6 12V6.5A2.5 2.5 0 0 1 8.5 4c1.3 0 2.3.9 2.5 2.1M8 19l-1 2M16 19l1 2"/>',
      garden: '<path d="M5 20c0-8.5 5.5-14 15-15 0 9.5-5.5 15-14 15M5 20c2.5-4.5 6-8 10.5-10.5"/>',
      patio: '<circle cx="12" cy="12" r="3.5"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
      garage: '<path d="M5 16.5V12l1.8-4.3A1.5 1.5 0 0 1 8.2 6.8h7.6a1.5 1.5 0 0 1 1.4.9L19 12v4.5M4.5 16.5h15M6 16.5V19M18 16.5V19M5 12h14"/><path d="M8 14.2h.01M16 14.2h.01" stroke-width="2.2"/>',
      pool: '<path d="M3 17c1.5 1.2 3 1.2 4.5 0s3-1.2 4.5 0 3 1.2 4.5 0 3-1.2 4.5 0M3 13c1.5 1.2 3 1.2 4.5 0s3-1.2 4.5 0 3 1.2 4.5 0 3-1.2 4.5 0M8 11V5.5a1.5 1.5 0 0 1 3 0M13 11V5.5a1.5 1.5 0 0 1 3 0"/>',
      study: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5v-13zM20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5v-13z"/>',
      solar: '<path d="M4 18h16l-2-8H6l-2 8zM9 10l-1 8M15 10l1 8M5 14h14M12 3v3M7.5 4.5 9 6M16.5 4.5 15 6"/>'
    };
    var RULES = [[/bed/i, "bed"], [/bath|shower/i, "bath"], [/garden|lawn|landscap/i, "garden"], [/patio|terrace|deck|braai|balcon/i, "patio"],
      [/garage|carport|parking/i, "garage"], [/pool/i, "pool"], [/study|office/i, "study"], [/solar|inverter|battery/i, "solar"]];
    function paint() {
      qsa(".sd2_feature").forEach(function (f) {
        var ic = qs(".sd2_feature_icon", f), tx = qs(".sd2_feature_text", f);
        if (!ic || !tx) { return; }
        var t = tx.textContent || "", key = "";
        RULES.some(function (r) { if (r[0].test(t)) { key = r[1]; return true; } return false; });
        if (!key) { ic.removeAttribute("data-icon"); ic.innerHTML = ""; return; }
        if (ic.getAttribute("data-icon") === key) { return; }
        ic.setAttribute("data-icon", key);
        ic.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + P[key] + "</svg>";
      });
    }
    d.addEventListener("sd2:catalogue", paint);
    d.addEventListener("sd2:selected", paint);
    paint();
  })();

  /* ----------------------------------------------------------- 19. investment case
     A "8.24% gross yield" chip beside each home's price, two rows and a button in section 11
     (finance), and a side drawer like the bond calculator's with the home's investment figures.
     Everything comes from the Units CMS via the map items: data-yield ("Gross Yield %", plain
     text like "8.24"), data-price, data-levy, data-rates. Estimated rent is derived, never stored:
     rent = price x yield / 100 / 12, so it can never disagree with the yield.
     Gated like prices: the yield % shows to everyone (it gives no price away); every rand
     figure carries data-sd2-price="derived" (only when GATED - the live-phase CSS draws a dash on any
     [data-sd2-price] for non-members, gate or no gate), so the head CSS shows a dash to non-members and a
     click opens sign-up (module 15). Drawer copy lives here in COPY.
     The investment pack PDF: set data-sd2-invest-pdf="<url>" on .sd2_page in the Designer; until
     then the download button reads "coming soon". */
  (function invest() {
    var COPY = {
      eyebrow: "Investment case",
      demand: "High-demand area for diplomats",   // Eugene's line (Waterkloof / Brooklyn embassy belt)
      heroLabel: "Estimated gross rental yield",
      bench: 7.1,
      benchLabel: "Gauteng full-title homes, average",
      benchSrc: "TPN / PayProp Rental Index, 2025",
      pdf: "Download the investment pack",
      pdfSoon: "Investment pack · coming soon",
      gate: "Sign up to see rent, running costs and returns in rand →",
      note: "Estimates for illustration only, not financial advice. Rent is estimated from the gross yield and the " +
            "purchase price; actual rent, vacancy, letting fees, tax and bond costs will differ. Levies and rates are " +
            "the 2027 budget estimates. Transfer duty saving compares buying this home resale at the same price " +
            "(SARS table from 1 March 2026)."
    };
    var html = d.documentElement, drawer = null, backdrop = null, cur = null, last = null;
    /* Styles ship with the module (every element here is built by it, so nothing paints unstyled).
       The last rule: the live-phase price prompts in the head CSS are not scoped to the gate, so an
       ungated live page (data-sd2-gate="off", ?sd2_demo=open) drew a stray dash after every price. */
    (function () {
      var st = d.createElement("style");
      st.setAttribute("data-sd2-inv-css", "");
      st.textContent =
      ".sd2_yield_chip{display:inline-flex;align-items:center;gap:.4em;padding:.45rem .8rem;border:1px solid rgba(169,117,75,.4);border-radius:999px;background:rgba(169,117,75,.08);color:#7A5234;font:600 .72rem/1 Manrope,sans-serif;letter-spacing:.02em;white-space:nowrap;cursor:pointer;transition:background-color .25s ease,border-color .25s ease;-webkit-appearance:none;appearance:none}" +
      ".sd2_yield_chip:hover,.sd2_yield_chip:focus-visible{background:rgba(169,117,75,.16);border-color:#A9754B}" +
      ".sd2_yield_chip_val{font:400 .875rem/1 Righteous,Arial,sans-serif;letter-spacing:.01em;color:#1C1A17}" +
      ".sd2_yield_chip_arrow{font-size:.8rem;transition:transform .25s ease}" +
      ".sd2_yield_chip:hover .sd2_yield_chip_arrow{transform:translate(2px,-2px)}" +
      ".sd2_price_row{align-items:center}" +
      ".sd2_fin_action{display:flex;flex-wrap:wrap;gap:.75rem}" +
      ".sd2_inv_homes{display:flex;flex-wrap:wrap;gap:.375rem}" +
      ".sd2_inv_home{min-width:2.5rem;height:2.5rem;padding:0 .8rem;border:1px solid rgba(28,26,23,.2);border-radius:999px;background:transparent;color:#1C1A17;font:500 .8125rem/1 Manrope,sans-serif;cursor:pointer;transition:background-color .2s ease,color .2s ease,border-color .2s ease;-webkit-appearance:none;appearance:none}" +
      ".sd2_inv_home:hover{border-color:#1C1A17}" +
      ".sd2_inv_home.is-active{background:#1C1A17;border-color:#1C1A17;color:#FCFAF7}" +
      ".sd2_inv_home:disabled{opacity:.35;cursor:not-allowed;text-decoration:line-through}" +
      ".sd2_inv_big{font-family:Righteous,Arial,sans-serif;margin-top:.5rem;font-size:2.375rem;line-height:1.1}" +
      ".sd2_inv_row_val{white-space:nowrap;text-align:right}" +
      ".sd2_inv_bench{display:grid;gap:.875rem}" +
      ".sd2_inv_bar{display:grid;grid-template-columns:1fr auto;gap:.4rem .75rem;align-items:baseline;font-size:.8125rem;color:#45413A}" +
      ".sd2_inv_bar_val{font-family:Righteous,Arial,sans-serif;color:#1C1A17}" +
      ".sd2_inv_bar_track{grid-column:1/-1;height:.5rem;border-radius:999px;background:rgba(28,26,23,.08);overflow:hidden}" +
      ".sd2_inv_bar_fill{width:0;height:100%;border-radius:inherit;background:#A9754B;transition:width .7s cubic-bezier(.2,.7,.2,1)}" +
      ".sd2_inv_bar.is-bench .sd2_inv_bar_fill{background:#8C867C}" +
      ".sd2_inv_src{color:#8C867C;font-size:.6875rem}" +
      ".sd2_inv_actions{display:grid;gap:.625rem}" +
      ".sd2_inv_actions .sd2_btn{width:100%}" +
      ".sd2_inv .sd2_btn[aria-disabled=true]{opacity:.45;cursor:default}" +
      ".sd2_inv_gate{display:none;color:#7A5234;font-size:.8125rem;text-decoration:underline;text-decoration-color:#C79A6E;text-underline-offset:4px}" +
      "html.sd2-gated:not(.sd2-member) .sd2_inv_gate{display:block}" +
      "html.sd2-gated:not(.sd2-member) .sd2_inv .sd2_calc_sub{display:none}" +
      "html.sd2-inv-open{overflow:hidden}" +
      ".sd2_inv_tag{justify-self:start;display:inline-flex;align-items:center;gap:.5em;padding:.4rem .75rem;border-radius:999px;background:rgba(138,147,128,.16);color:#4B5343;font:600 .72rem/1.2 Manrope,sans-serif;letter-spacing:.02em}" +
      ".sd2_inv_tag::before{content:\"\";width:.4rem;height:.4rem;border-radius:50%;background:#8A9380}" +
      ".sd2_inv_tag.is-fin{margin-top:1.5rem}" +
      "@media screen and (max-width: 479px){.sd2_price_row{align-items:flex-start}.sd2_fin_action .sd2_btn{width:100%}}" +
      "html.sd2-live:not(.sd2-gated):not(.sd2-member) [data-sd2-price]::after{content:none}" +
      "html.sd2-gated:not(.sd2-member) [data-sd2-from]::after{content:\"From \" attr(data-sd2-from);text-decoration:none}";
      d.head.appendChild(st);
    })();

    function pct(v) { return v.toFixed(2) + "%"; }   // "8.00%", as in the developer's schedule
    // SARS transfer duty from 1 March 2026 - what a resale buyer would pay at this price.
    function duty(p) {
      var B = [[13310000, 1241456, 0.13], [2994800, 106784, 0.11], [2329300, 53544, 0.08], [1663800, 13614, 0.06], [1210000, 0, 0.03]];
      for (var i = 0; i < B.length; i++) { if (p > B[i][0]) { return B[i][1] + (p - B[i][0]) * B[i][2]; } }
      return 0;
    }
    function fig(u) {
      var levy = XP ? u.levy : (u.levy || (u.detail ? num(text(qs("[data-sd2-detail=levies]", u.detail))) : 0));
      var rates = XP ? u.rates : (u.rates || (u.detail ? num(text(qs("[data-sd2-detail=rates]", u.detail))) : 0));
      var rent = u.price * u.yld / 100 / 12;
      return { yld: u.yld, rent: rent, levy: levy, rates: rates, costs: levy + rates,
               net: u.price ? (rent - levy - rates) * 12 / u.price * 100 : 0, duty: duty(u.price) };
    }
    function homes() { return UNITS.filter(function (u) { return u.yld > 0 && (XP || u.price > 0); }); }   // XP: the yield % is public, the price is not
    function range(list) {
      var pool = list.filter(function (u) { return u.status === "Available"; });
      if (!pool.length) { pool = list; }
      var ys = pool.map(function (u) { return u.yld; });
      var lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys);
      return lo === hi ? pct(lo) : pct(lo).replace("%", "") + " to " + pct(hi);
    }
    function el(tag, cls, txt, attrs) {
      var n = d.createElement(tag);
      if (cls) { n.className = cls; }
      if (txt !== undefined && txt !== null) { n.textContent = txt; }
      Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
      return n;
    }
    function row(key, inv, derived) {
      var r = el("div", "sd2_calc_row");  // own value class: module 15 dashes every .sd2_calc_row_val / .sd2_calc_big
      r.appendChild(el("div", "sd2_calc_field_key", key));
      var v = el("div", "sd2_inv_row_val", "", { "data-inv": inv });
      if (derived && GATED) { v.setAttribute("data-sd2-price", "derived"); }
      r.appendChild(v);
      return r;
    }
    function bar(cls, inv) {
      var b = el("div", "sd2_inv_bar" + (cls ? " " + cls : ""));
      b.appendChild(el("div", "sd2_inv_bar_key", "", { "data-inv": inv + "-key" }));
      b.appendChild(el("div", "sd2_inv_bar_val", "", { "data-inv": inv + "-val" }));
      var t = el("div", "sd2_inv_bar_track");
      t.appendChild(el("div", "sd2_inv_bar_fill", "", { "data-inv": inv + "-fill" }));
      b.appendChild(t);
      return b;
    }

    /* ---- the drawer (built once, beside the bond calculator's) */
    function build() {
      if (drawer) { return; }
      var host = qs(".sd2_calc_wrap") || d.body;
      backdrop = el("div", "sd2_calc_backdrop", "", { "data-sd2-inv-backdrop": "" });
      drawer = el("aside", "sd2_calc sd2_inv", "", { role: "dialog", "aria-label": COPY.eyebrow, "aria-hidden": "true", "data-sd2-inv": "" });
      var head = el("div", "sd2_calc_head"), hc = el("div", "sd2_calc_headcopy");
      hc.appendChild(el("div", "sd2_calc_eyebrow", COPY.eyebrow));
      hc.appendChild(el("div", "sd2_calc_title", "", { "data-inv": "title" }));
      head.appendChild(hc);
      head.appendChild(el("a", "sd2_calc_close", "×", { href: "#", "aria-label": "Close", "data-sd2-inv-close": "" }));
      drawer.appendChild(head);

      var tabs = el("div", "sd2_inv_homes", "", { role: "group", "aria-label": "Choose a home" });
      homes().forEach(function (u) {
        var b = el("button", "sd2_inv_home", u.n, { type: "button", "data-unit": u.slug, "aria-label": "Home " + u.n + (u.status === "Sold" ? " (sold)" : "") });
        if (u.status === "Sold") { b.disabled = true; }
        tabs.appendChild(b);
      });
      drawer.appendChild(tabs);

      drawer.appendChild(el("div", "sd2_inv_tag", COPY.demand));
      var hero = el("div", "sd2_calc_hero");
      hero.appendChild(el("div", "sd2_calc_label", COPY.heroLabel));
      hero.appendChild(el("div", "sd2_inv_big", "", { "data-inv": "yld" }));
      var sub = el("div", "sd2_calc_sub");
      sub.appendChild(el("div", "sd2_calc_sub_item", "≈"));
      sub.appendChild(el("div", "sd2_calc_sub_item", "", GATED ? { "data-inv": "rent", "data-sd2-price": "derived" } : { "data-inv": "rent" }));
      sub.appendChild(el("div", "sd2_calc_sub_item", "a month in rent"));
      hero.appendChild(sub);
      drawer.appendChild(hero);

      drawer.appendChild(el("a", "sd2_inv_gate", COPY.gate, { href: "#", "data-sd2-signin": "" }));

      var rows = el("div", "sd2_calc_rows");
      rows.appendChild(row("Est. monthly rent", "rent2", true));
      rows.appendChild(row("Levies + rates, monthly", "costs", true));
      rows.appendChild(row("Net yield after levies & rates", "net", false));
      rows.appendChild(row("Purchase price (VAT incl.)", "price", true));
      rows.appendChild(row("Transfer duty saved vs resale", "duty", true));
      drawer.appendChild(rows);

      var bench = el("div", "sd2_inv_bench");
      bench.appendChild(el("div", "sd2_calc_field_key", "How it compares · gross yield"));
      bench.appendChild(bar("", "me"));
      bench.appendChild(bar("is-bench", "bm"));
      bench.appendChild(el("div", "sd2_inv_src", "Benchmark: " + COPY.benchSrc));
      drawer.appendChild(bench);

      var acts = el("div", "sd2_inv_actions");
      var url = PAGE.getAttribute("data-sd2-invest-pdf") || "";
      var pdf = el("a", "sd2_btn is-dark", url ? COPY.pdf : COPY.pdfSoon, url ? { href: url, target: "_blank", rel: "noopener" } : { href: "#", "aria-disabled": "true", tabindex: "-1" });
      acts.appendChild(pdf);
      acts.appendChild(el("a", "sd2_btn is-outline-dark", "Open the Bond Calculator", { href: "#", "data-sd2-inv-calc": "" }));
      drawer.appendChild(acts);
      drawer.appendChild(el("p", "sd2_calc_note", COPY.note));

      host.appendChild(backdrop);
      host.appendChild(drawer);
    }

    function paint() {
      var u = unitBy(cur);
      if (!u || !drawer) { return; }
      var f = fig(u), t = TYPES[u.typeSlug];
      var set = function (k, v) { qsa("[data-inv=\"" + k + "\"]", drawer).forEach(function (n) { n.textContent = v; }); };
      set("title", "Home " + u.n + " · Type " + u.letter + (t && t.desc ? " · " + t.desc.toLowerCase() : ""));
      set("yld", pct(f.yld));
      set("rent", mny(f.rent));
      set("rent2", mny(f.rent));
      set("costs", f.costs ? money(f.costs) : "·");
      set("net", f.costs ? pct(f.net) : "·");
      set("price", mny(u.price));
      set("duty", mny(f.duty));
      set("me-key", "Home " + u.n + ", Sanford Heart");
      set("me-val", pct(f.yld));
      set("bm-key", COPY.benchLabel);
      set("bm-val", COPY.bench.toFixed(1) + "%");
      var max = Math.max(f.yld, COPY.bench) * 1.15;
      var mf = qs("[data-inv=\"me-fill\"]", drawer), bf = qs("[data-inv=\"bm-fill\"]", drawer);
      if (mf) { mf.style.width = (f.yld / max * 100).toFixed(1) + "%"; }
      if (bf) { bf.style.width = (COPY.bench / max * 100).toFixed(1) + "%"; }
      qsa(".sd2_inv_home", drawer).forEach(function (b) {
        var on_ = b.getAttribute("data-unit") === u.slug;
        b.classList.toggle("is-active", on_);
        b.setAttribute("aria-pressed", on_ ? "true" : "false");
      });
    }

    function open(slug, from) {
      var list = homes();
      if (!list.length) { return; }
      build();
      var pickable = function (x) { return x && x.yld > 0 && x.status !== "Sold"; };
      var u = unitBy(slug);
      if (!pickable(u)) { u = unitBy(SEL.selected); }
      if (!pickable(u)) { u = list.filter(pickable)[0] || list[0]; }
      cur = u.slug;
      last = from || d.activeElement;
      paint();
      drawer.classList.add("is-open");
      drawer.setAttribute("aria-hidden", "false");
      backdrop.classList.add("is-open");
      html.classList.add("sd2-inv-open");
      var c = qs("[data-sd2-inv-close]", drawer);
      if (c) { setTimeout(function () { try { c.focus({ preventScroll: true }); } catch (e) {} }, 60); }
    }
    function close() {
      if (!drawer || !drawer.classList.contains("is-open")) { return; }
      drawer.classList.remove("is-open");
      drawer.setAttribute("aria-hidden", "true");
      backdrop.classList.remove("is-open");
      html.classList.remove("sd2-inv-open");
      if (last && last.focus) { try { last.focus({ preventScroll: true }); } catch (e) {} }
    }

    /* ---- chips beside each home's price, and the finance section */
    function decorate() {
      var list = homes();
      if (!list.length) { return; }
      list.forEach(function (u) {
        if (!u.detail) { return; }
        var old = qs(".sd2_yield_chip", u.detail);
        if (u.status === "Sold") { if (old) { old.remove(); } return; }
        if (old) { return; }
        var rowEl = qs(".sd2_price_row", u.detail);
        if (!rowEl) { return; }
        var chip = el("button", "sd2_yield_chip", "", { type: "button", "data-sd2-invest-open": "", "data-unit": u.slug,
                                                        "aria-label": "Investment case for home " + u.n + ": " + pct(u.yld) + " estimated gross yield" });
        chip.appendChild(el("span", "sd2_yield_chip_val", pct(u.yld)));
        chip.appendChild(d.createTextNode(" gross yield "));
        chip.appendChild(el("span", "sd2_yield_chip_arrow", "↗", { "aria-hidden": "true" }));
        rowEl.appendChild(chip);
      });
      var rowsHost = qs(".sd2_fin_rows");
      if (rowsHost && !qs("[data-sd2-inv-fin]", rowsHost)) {
        var after = qs("[data-sd2-fin=transfer]", rowsHost);
        after = after ? after.closest(".sd2_fin_row") : null;
        var mk = function (key, k, derived) {
          var r = el("div", "sd2_fin_row", "", { "data-sd2-inv-fin": k });
          r.appendChild(el("div", "sd2_fin_key", key));
          var v = el("div", "sd2_fin_val", "", { "data-inv-fin": k });
          if (derived && GATED) { v.setAttribute("data-sd2-price", "derived"); }
          r.appendChild(v);
          return r;
        };
        var r1 = mk("Est. gross rental yield", "yld", false), r2 = mk("Transfer duty saved vs resale", "duty", true);
        if (after && after.nextSibling) { rowsHost.insertBefore(r1, after.nextSibling); rowsHost.insertBefore(r2, r1); }
        else { rowsHost.appendChild(r2); rowsHost.appendChild(r1); }
      }
      var act = qs(".sd2_fin_action");
      if (act && !qs(".sd2_inv_tag", act.parentNode)) { act.parentNode.insertBefore(el("div", "sd2_inv_tag is-fin", COPY.demand), act); }
      if (act && !qs("[data-sd2-invest-open]", act)) {
        act.appendChild(el("a", "sd2_btn is-outline-dark", "See the Investment Case →", { href: "#", "data-sd2-invest-open": "" }));
      }
      paintFin();
      if (XP && drawer && cur && drawer.classList.contains("is-open")) { paint(); }   // member prices arrived while the drawer was open
    }
    function paintFin() {
      var list = homes();
      if (!list.length) { return; }
      var u = !PRE && SEL.selected ? unitBy(SEL.selected) : null;
      if (u && !(u.yld > 0)) { u = null; }
      var y = qs("[data-inv-fin=yld]"), du = qs("[data-inv-fin=duty]");
      if (y) { y.textContent = u ? pct(u.yld) : range(list); }
      var p = XP && !MP.ok ? 0 : (u ? u.price : fromPrice());
      if (du) { du.textContent = p ? "≈ " + money(duty(p)) : "·"; }
    }

    on(d, "click", function (e) {
      var t = e.target.closest && e.target.closest("[data-sd2-invest-open], [data-sd2-inv-close], [data-sd2-inv-backdrop], [data-sd2-inv-calc], .sd2_inv_home, .sd2_inv [data-sd2-signin], .sd2_inv [aria-disabled=true]");
      if (!t) { return; }
      if (t.hasAttribute("data-sd2-signin")) { close(); return; }   // module 15 opens sign-up
      e.preventDefault();
      e.stopPropagation();
      if (t.hasAttribute("data-sd2-invest-open")) { open(t.getAttribute("data-unit"), t); }
      else if (t.classList.contains("sd2_inv_home")) { if (!t.disabled) { cur = t.getAttribute("data-unit"); paint(); } }
      else if (t.hasAttribute("data-sd2-inv-calc")) {
        close();
        var c = qs(".sd2_fin_action [data-sd2-calc-open]") || qs("[data-sd2-calc-open]");
        if (c) { setTimeout(function () { c.click(); }, 50); }
      }
      else if (t.getAttribute("aria-disabled") === "true") { /* pack not published yet */ }
      else { close(); }
    }, true);
    on(d, "keydown", function (e) { if (e.key === "Escape") { close(); } });
    d.addEventListener("sd2:catalogue", decorate);
    d.addEventListener("sd2:selected", paintFin);
    w.SD2_INVEST = { open: open, close: close, figures: function (slug) { var u = unitBy(slug); return u ? fig(u) : null; } };
  })();

  /* ----------------------------------------------------------- 14. boot the catalogue-driven parts */
  (function boot() {
    readTypes();
    readUnits();
    xpInventory();   // prices from Xano (switch): public from-prices, in flight while the page paints
    gateScrub();     // ...and no Designer placeholder survives for a visitor who is not a member
    log("types", Object.keys(TYPES), "units", UNITS.map(function (u) { return u.no + ":" + u.status; }));
    paintCounts();
    tones();
    positionPins();
    bindSelector();
    try { d.dispatchEvent(new CustomEvent("sd2:catalogue")); } catch (e) {}
    // Team cards: the CMS phone is plain text, so build the dial link here and drop empty contacts.
    qsa(".sd2_team_contact").forEach(function (a) {
      var t = text(a);
      if (!t) { a.style.display = "none"; return; }
      if (/^[\d\s()+-]{7,}$/.test(t)) { a.setAttribute("href", "tel:" + t.replace(/[^\d+]/g, "")); }
    });
    /* Team: one CMS list (Teams, filtered to this property), shown in the Portal Group order
       the owners' portal uses — Heartland, the builder, conveyancer & bond. Each card carries
       its group as bound text ([data-sd2-team-group], hidden); the cards are sorted into one
       labelled grid per group here. Someone added to a group in the CMS just appears. */
    (function teamGroups() {
      var host = qs(".sd2_team_host");
      if (!host) { return; }
      var items = qsa(".w-dyn-item", host);
      if (!items.length) { return; }
      var ORDER = [["Heartland", "Heartland Property Developers"], ["Builder", "The builder"], ["Conveyancer & Bond", "Conveyancing & bond"]];
      var groups = {};
      items.forEach(function (it) {
        var g = text(qs("[data-sd2-team-group]", it)) || "Heartland";
        (groups[g] = groups[g] || []).push(it);
      });
      var keys = ORDER.map(function (o) { return o[0]; }).concat(Object.keys(groups).filter(function (k) {
        return !ORDER.some(function (o) { return o[0] === k; });
      }));
      var wrap = d.createElement("div");
      wrap.className = "sd2_team_groups";
      keys.forEach(function (k) {
        if (!groups[k]) { return; }
        var sec = d.createElement("div"); sec.className = "sd2_team_group";
        var h = d.createElement("div"); h.className = "sd2_team_group_head";
        var label = ORDER.filter(function (o) { return o[0] === k; })[0];
        h.textContent = label ? label[1] : k;
        var grid = d.createElement("div"); grid.className = "sd2_team_grid"; grid.setAttribute("role", "list");
        groups[k].forEach(function (it) {
          // The group heading already says "Heartland Property Developers".
          if (k === "Heartland") { qsa(".sd2_team_company", it).forEach(function (c) { c.style.display = "none"; }); }
          grid.appendChild(it);
        });
        sec.appendChild(h); sec.appendChild(grid); wrap.appendChild(sec);
      });
      var list = qs(".w-dyn-list", host);
      host.insertBefore(wrap, list || null);
      if (list) { list.style.display = "none"; }
      // A card's website link only when the CMS has one.
      qsa(".sd2_team_web", wrap).forEach(function (a) {
        var href = a.getAttribute("href") || "";
        if (!href || href === "#" || !text(a)) { a.style.display = "none"; }
      });
    })();

    /* Supporting documents come from the property's docs item (Portal - Unit Docs). A row
       whose "Coming soon" switch is on renders its .sd2_doc_soon tag; that row is not a
       download. A row with no file behind it is treated the same way. */
    qsa(".sd2_text_doc-link").forEach(function (a) {
      var href = a.getAttribute("href") || "";
      var soon = !!qs(".sd2_doc_soon", a) || !href || href === "#";
      a.classList.toggle("is-soon", soon);
      if (soon) {
        a.removeAttribute("href");
        a.setAttribute("aria-disabled", "true");
        a.setAttribute("title", "Coming soon");
      } else {
        a.setAttribute("target", "_blank");
        a.setAttribute("rel", "noopener");
      }
    });

    /* The home-loan application link lives on the Portal - Dashboards item (Pre-qualification
       Link) and is bound on "Start Your Application". The calculator's "Get Pre-Qualified"
       sits outside any Collection List, so it borrows that href. */
    var evo = qs("[data-sd2-evo-src]");
    var evoHref = evo ? evo.getAttribute("href") : "";
    if (evoHref && evoHref !== "#") {
      qsa("[data-sd2-evo], [data-sd2-evo-src]").forEach(function (a) {
        a.setAttribute("href", evoHref);
        a.setAttribute("target", "_blank");
        a.setAttribute("rel", "noopener");
      });
    }

    // Let the other modules know which home is selected (upgrades filter, finance).
    var lastSel = null;
    setInterval(function () {
      if (SEL.selected !== lastSel) {
        lastSel = SEL.selected;
        try { d.dispatchEvent(new CustomEvent("sd2:selected", { detail: { slug: SEL.selected } })); } catch (e) {}
      }
    }, 150);
    // Field names and placeholders can't be set through the Webflow API (the published
    // form still says name="field", placeholder="Example Text"). Until they are set in
    // the Designer, give the inputs the names the reserve hand-off and Xano expect.
    var FIELDS = { "sd2-first-name": ["First-Name", "First name"], "sd2-last-name": ["Last-Name", "Last name"],
                   "sd2-email": ["Email", "Email"], "sd2-contact-number": ["Contact-Number", "Mobile"],
                   "sd2-message": ["Message", "Anything we should know?"], "sd2-unit-id": ["Unit ID", ""] };
    Object.keys(FIELDS).forEach(function (id) {
      var el = d.getElementById(id);
      if (!el) { return; }
      if (/^field(-\d+)?$/i.test(el.getAttribute("name") || "")) { el.setAttribute("name", FIELDS[id][0]); el.setAttribute("data-name", FIELDS[id][0]); }
      var ph = el.getAttribute("placeholder");
      if (!ph || ph === "Example Text") { if (FIELDS[id][1]) { el.setAttribute("placeholder", FIELDS[id][1]); } else { el.removeAttribute("placeholder"); } }
    });
    paintSelected();   // re-fill Unit ID now that the field carries its name
    gateScrub();
    BOOTED = true;
    d.documentElement.classList.add("sd2-ready");
    w.SD2 = { units: function () { return UNITS; }, types: function () { return TYPES; }, pick: pick, state: SEL };
  })();
  /* ----------------------------------------------------------- a11y (14 Oct 2026)
     1. Pause controls (WCAG 2.2.2). Every looping video has a small Designer button in a corner
        of its frame: [data-sd2-pause="<what it is>"], class .sd2_pause. It pauses/plays every
        <video> in its scope (the closest [data-sd2-pause-scope], else its parent), stays hidden
        until one of them is actually playing (so it never shows with reduced motion or Save-Data,
        when nothing moves), and the choice sticks: the scope carries data-sd2-paused, which
        attachVideo() and the life chapters check before they play.
     2. Modals keep Tab inside themselves (2.4.3): auth, points of interest, lift, lightbox, drawers.
     3. Links that are really buttons (href="#") say so, and Space works on them (4.1.2). */
  (function pauses() {
    qsa("[data-sd2-pause]").forEach(function (btn) {
      var scope = btn.closest("[data-sd2-pause-scope]") || btn.parentElement;
      if (!scope) { return; }
      if (btn.tagName === "BUTTON") { btn.type = "button"; }
      var what = btn.getAttribute("data-sd2-pause") || "video";
      var vids = function () { return qsa("video", scope); };
      var paint = function (p) { btn.classList.toggle("is-paused", p); btn.setAttribute("aria-label", (p ? "Play " : "Pause ") + what); };
      var show = function () { btn.style.display = ""; };
      btn.style.display = "none";
      paint(false);
      on(scope, "playing", show, true);
      if (vids().some(function (v) { return !v.paused; })) { show(); }
      on(btn, "click", function (e) {
        e.preventDefault(); e.stopPropagation();
        var p = !scope.hasAttribute("data-sd2-paused");
        if (p) { scope.setAttribute("data-sd2-paused", ""); vids().forEach(function (v) { v.pause(); }); }
        else {
          scope.removeAttribute("data-sd2-paused");
          vids().forEach(function (v) { if (v.currentSrc || v.getAttribute("src")) { var pr = v.play(); if (pr && pr.catch) { pr.catch(function () {}); } } });
        }
        paint(p);
      });
    });
  })();

  (function trapFocus() {
    var MODALS = ".sd2_auth.is-open, .sd2_poi.is-open, .sd2_lift_lb.is-open, .sd2_lb.is-open, .sd2_calc.is-open";
    var FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    on(d, "keydown", function (e) {
      if (e.key !== "Tab") { return; }
      var m = qsa(MODALS).pop();
      if (!m) { return; }
      var f = qsa(FOCUSABLE, m).filter(function (el) { return !el.closest("[inert]") && (el.offsetWidth || el.offsetHeight || el.getClientRects().length); });
      if (!f.length) { return; }
      var first = f[0], last = f[f.length - 1], a = d.activeElement;
      if (!m.contains(a)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && a === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
    });
  })();

  (function buttonLinks() {
    qsa('a[href="#"]', PAGE).forEach(function (a) { if (!a.hasAttribute("role")) { a.setAttribute("role", "button"); } });
    on(d, "keydown", function (e) {
      if (e.key !== " " || e.defaultPrevented) { return; }
      var a = e.target;
      if (a && a.matches && a.matches('a[role="button"]')) { e.preventDefault(); a.click(); }
    });
  })();
})(window, document);
