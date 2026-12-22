# heartland-scripts

Front-end bundles for Heartland's reserve flow, owner portal and development pages, served by jsDelivr.

The working rules are in `CLAUDE.md`.

| File | What it is |
|---|---|
| `heartland-reserve.js` | the reserve flow and the owner portal, on `/reserve-flow`, `/portal*` and the development pages |
| `heartland-napier.js`, `heartland-polaris.js`, `heartland-sanford-v2.js`, `heartland-glenwood.js`, `heartland-chs/` | one development or residence each |
| `heartland-sanford.js`, `heartland-sv.js`, `hl-*.js` | not loaded by `heartland-site`. Check whether another site still loads one before changing or removing it |
| `heartland-console.js` | the old sales console, replaced by the `heartland-sales` repo (sales.heartland.co.za) in November 2026 |

`src/` holds page snippets, tracking imports and tooling; nothing loads it. `src/build_console.py` built the old console from an HTML file that has been deleted, so it no longer runs.

## How a change reaches the live site

`www.heartland.co.za` (repo `heartland-site`) loads each file at a **pinned commit**, some with an integrity hash. A push here changes nothing on www by itself:

1. Merge the change here and note the commit SHA.
2. In `heartland-site`, change the pin to that SHA, and the `integrity` hash where there is one, in a pull request.
3. Check the page on that branch's preview before it is merged.

A page outside `heartland-site` that loads a file `@main` would get a push straight away, once the CDN cache clears. Whether any still does has not been checked since the move off Webflow, so treat a push to `main` as live. To clear the cache, open `https://purge.jsdelivr.net/gh/daniellun-tov/heartland-scripts@main/<file>`, then open the `cdn.jsdelivr.net` address and look for the change: on 25 Aug 2026 a purge reported `finished` while the old file was still served for over an hour.

## Tests

```sh
npm install --prefix tests      # once
./tests/run.sh                  # every suite
./tests/run.sh reserve portal   # just those
```

The suites stub `fetch`, so they show the page handles the answers it is given, not that Xano gives them. `tests/README.md` explains each family. GitHub runs them only when `heartland-console.js` or `tests/` changes, so run them yourself after changing any other bundle.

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
