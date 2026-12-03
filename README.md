# heartland-scripts

Front-end code for Heartland Property Developers, served to the Webflow sites by
jsDelivr. **Everything at the top level of this repo is live the moment it is pushed
and the CDN cache clears.**

| File | Loaded by | Built from |
|---|---|---|
| `heartland-reserve.js` | the brochure sites, `/reserve-flow`, `/reserve-v2`, `/portal`, `/portal-login`, `/portal-order`, `/portal-documents` | hand-written; this file is the source |
| `heartland-console.js` | `/sales-console` | **built** — see below |

Anything under `src/` is source and tooling. Nothing loads it; it is here so the build
is reproducible by whoever picks this up next.

## The console is built, the reserve flow is not

`heartland-console.js` is generated. Do not edit it — the header says so too, and an edit
would be silently overwritten by the next build.

```
src/heartland-sales-console.html   the source you edit; opens in a browser as-is
src/build_console.py               the build
heartland-console.js               the output, and the only file the CDN serves
```

```sh
python3 src/build_console.py
```

The HTML stays the source of truth because it is the only form you can open and click
through without a build. The build lifts its `<template>` into a JS string and swaps the
three-line bootstrap that read that template out of the page. It fails loudly rather than
guessing if either boundary has moved.

## After any push

Purge, then **verify what the CDN actually returns**:

```
https://purge.jsdelivr.net/gh/daniellun-tov/heartland-scripts@main/heartland-console.js
https://purge.jsdelivr.net/gh/daniellun-tov/heartland-scripts@main/heartland-reserve.js
```

> A purge reporting `finished` is **not** proof. On 25 Aug 2026 a push sat behind the
> jsDelivr cache for over an hour *including after a successful purge*, and the reserve
> flow rendered blank the whole time. Open the `cdn.jsdelivr.net` URL and look for the
> change you just made.

Both files are pinned to `@main`, so a push reaches production without a Webflow publish.
That is the point, and it is also the risk: **there is no staging.** Run the test suite
before pushing.

## Tests

The suites are not in this repo yet. `test-editors.js` runs the console in jsdom against
the **built bundle** — not the HTML — so a build that dropped the template or broke the
bootstrap fails the suite rather than the sales team's morning.

## Reserve-flow step events (Pulse bridge E)

`heartland-reserve.js` fires one GA4 event per step of the reserve journey so Heartland Pulse can show drop-off inside the flow. Module `HLTrack` (above the flow module) pushes `{event:"hl_track", hl_name:"reserve_<step>", development, event_id}` to the dataLayer and the name to Clarity; the existing GTM tag **HL - GA4 - Sanford CTA Event** forwards it (event name = `hl_name`).

| Step | `hl_name` | Fires when |
|---|---|---|
| 1 | `reserve_unit_chosen` | leaving the unit step for details |
| 2 | `reserve_details_sent` | Xano accepted the confirm write |
| 3 | `reserve_payment_started` | checkout prepared, buyer sent to Payfast |
| 4 | `reserve_paid` | Xano says `confirmed` (only in a browser that started the payment) |
| 5 | `reserve_otp_started` | the buyer opened the OTP signing link in the portal |

Once per reservation per step (localStorage, falling back to memory). `event_id` is the reservation uuid; no name, email, phone or amount goes into an event. The names are the contract in `heartland-pulse/src/lib/reserve-steps.ts`: change both together. The existing `reserve_submit`, `checkout_click` and `reservation_complete` events from the Sanford listener are untouched.

**GTM and GA4 (Daniel):** import or hand-add the two parameters to the GA4 tag (`development`, `event_id`, with Data Layer Variables `DLV - development` and `DLV - event_id`; both are in `src/tracking/sanford-gtm-import.json`), publish, then register the GA4 custom dimension `development` (event scope). Pulse's `ga4_reserve` job logs *skipped* until that dimension exists.
