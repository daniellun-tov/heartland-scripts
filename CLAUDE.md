# heartland-scripts

Front-end bundles for Heartland's reserve flow, owner portal and development pages. They handle real reservations and payments. `README.md` says what each file is and how a change reaches the live site.

- One branch and one pull request per piece of work. Treat a push to `main` as live: www uses pinned commits, but another page may still load `@main`.
- A change is on www only once the pin in `heartland-site` is changed too, with its `integrity` hash where there is one. That is a separate pull request there.
- Run `./tests/run.sh <suite>` for the bundle you changed. GitHub does not run the tests for most files.
- The sales console is in the `heartland-sales` repo. Don't change `heartland-console.js` here.
- `docs/naming-registry.md` says which names are frozen (form fields, slugs, Memberstack and Payfast values). Read it before naming or renaming anything that crosses a boundary.
- `docs/reservation-architecture.md` and `docs/phase-1-runbook.md` are the design from August 2026. Use them for reasoning; where they differ from the code or from Xano, the code and Xano are right.
- Prices use the rand format with ordinary spaces (`R 3 595 000`, `R 4 120,88`), never non-breaking spaces.
- Reserve-flow event names are shared with Heartland Pulse (`src/lib/reserve-steps.ts` there): change both together, and never put a name, email, phone number or amount in an event.
- Test data is labelled "test", never "Claude".
