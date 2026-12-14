# Heartland sales console: reference traps

Read the section that matches the work before you start. Moved out of SKILL.md on 14 Dec 2026 to keep the skill under the size limit.

## XanoScript traps

**The ones that bite most often are in the gates above.** These are the rest.

- **`db.add_or_edit` DEEP-MERGES a json column** — it does not replace. Removing a key from a
  map and writing it back is a no-op. This is why every registry is **one row per decision**
  rather than a map on one row: a map cannot express "this key is no longer decided".
- **`db.edit` REPLACES a json column.** Only `add_or_edit` merges. Proved by widening an enum
  from eight allowed values to nine and writing the eight back. The two verbs differ on the one
  column type where it matters most — know which you are holding.
- **`db.add_or_edit` writes ONLY the fields it names**, and that is load-bearing rather than
  incidental. It is what lets an importer stop clobbering a column: drop the field from the
  data block and every existing value survives untouched. Both importers rely on it to leave
  genuine variant overrides alone.
- **`db.edit`'s `data` block must be a literal.** `data = $w.data` is a syntax error. Name
  every field — which means the write carries them all and would blank the ones you did not
  mention, so have a lambda emit a MERGED row.
- **AN OBJECT LITERAL CONTAINS ONLY REFERENCES — NOT TERNARIES, AND NOT FILTER CHAINS.** A
  ternary swallows every key after it: the value comes back `null` *and* the following keys
  vanish. A filter chain throws instead —
  `hold_minutes : ($prop.hold_minutes|first_notempty:10)` inside a response literal is
  ERROR_FATAL **"Not numeric."**, while the identical chain on the right of a `var` block has
  worked in `checkout_reservation` for weeks. A bare comparison (`retaken : $x == "expired"`)
  is the same fault. Compute in a lambda or a var; put `$references` in the literal. A ternary
  branch using a filter needs parentheses: `x == null ? "" : ($x|trim)`.
- **Nested ternaries do not parse** — reported as "unexpected '?'" tens of lines from the real
  one. Use a `conditional` block. Single-line ternaries are fine; multi-line ones are not.
- **Reading a path off a NULL is FATAL IN BOTH FORMS.** This card used to say it was fatal in
  `var.update` but yielded `null` in `var $x { value = ... }`. That second half only holds when
  the **parent object exists** and the key does not. A `db.get` that matches nothing returns
  NULL, and then:

  ```
  db.get res_reservations { field_name = "active_hold_key" ... } as $holder
  var $holder_id { value = $holder.id }   // ERROR_FATAL: Unable to locate var: holder.id
  ```

  **The ordinary case — nobody holds this home — is the one that throws.** Hand the whole row
  to a lambda (`var $row { value = $holder }`) and unpack it there, where a null is a null and
  a missing key is `undefined`; or give the row its own `precondition ($x != null)` before
  anything reads a path off it. **This is also what kills test suites**: a call the server
  refused leaves the id path absent, the next line dies, and the run leaves fixture rows behind.
- **`$var.input` does not exist inside a lambda.** `$input.<field>` works; `$var.input` does
  not. Copy anything else the lambda needs into a var first. A lambda that dies returns `null`
  and the next step silently writes `null` into a column.
- **No backslashes inside triple-quoted lambdas** for regex escapes or `\n`; use `[0-9]`. An
  escaped quote is fine: on 20 Nov a probe returned `'can\'t'` as `can't` (length 5).
- **The lambda environment is ordinary JavaScript, `Array.prototype.join` and `Array.isArray`
  included.** An earlier version of this card said `join` was missing; a probe disproved it, and
  the wrong note sat here for days. The original `.join is not a function` was `join` called on
  an **object** keyed by field name rather than an array — so **check the shape of the thing
  before blaming the built-in**, because a modelling mistake was hiding behind it. Functions-as-
  values, closures and `typeof` all behave normally.
- **`~` CONCATENATES SCALARS ONLY.** Interpolating an array into a `precondition` message throws
  `"Not scalar."` as ERROR_FATAL — the guard fires correctly and then dies building its own
  message, turning a 400 that explains itself into a 500 that explains nothing. Join lists in
  the lambda and interpolate the string.
- **A `where` clause must be on ONE line.** Continuing with `&&` on a second line reports
  `unexpected '&&'`, and the line number points at a comment.
- **`/* */` is rejected inside a stack.** Use `//` on every line.
- **`$list|map:"id"` does not parse.** Build id lists in a lambda, or query by a scalar column.
- **Line numbers in syntax errors are unreliable** when a script has a comment header. Read
  the quoted token, not the line.
- **`res_events.source` is an enum** — `web | itn | task | admin`, with **no `staff`**. It
  throws at the LAST step, after earlier writes have committed. Staff actions file as `admin`
  with the person in the payload; a scheduled sweep files as `task`.
- **`contains:` is a substring match.** Comma-wrap both sides or `polaris` matches
  `polaris-north`. It once accepted `INVALID` for `VALID`.
- **A filter chain on the right of `&&` evaluates to null, not false.** Default the var to
  `false` and set it inside a `conditional`.
- **A 4xx is NOT an exception.** `api.request` returns a status; `try_catch` only sees
  transport failures. Read `$call.response.status`. And a failed `api.request` step does not
  mean the call did not happen — **never blind-retry an external write after an exception**.
- **`params = {}` is silently stripped on save.**
- **A bare literal `0` at the end of a line in a multi-line object literal swallows the next
  line** — the `0` becomes null AND the following key vanishes. It applies to `params = { }`
  blocks, which means **it can bite inside a test suite's own fixture**: two smoke checks went
  red because `patio_area_sqm: 0` ate `total_area_sqm: 250`, and the cause was in the test
  rather than in the code. Put the zero last, or write `0,`.
- **A `//` comment inside a `response { }` block becomes a response KEY.**
- **`"now"` in a response block returns the literal string** — use `"now"|to_timestamp`. Still
  wrong on `public/config` and on `GET public/reservations/{uuid}`, both of which hand callers
  the five-character string. It FAILS SAFE — `Number("now")` is `NaN`, so a clock-offset
  correction quietly falls back to the device clock — which is exactly why it survived: **a
  protection that was designed and never engages looks identical to one that works.**
- **`json x?` IS OPTIONAL BUT NOT NULLABLE.** Xano's empty default for a json column is `{}`,
  and `{}` is truthy — so `x || null` is a falsiness test that answers "there is a value" for
  every row that never set one. Declare `json? x?`, and test the SHAPE:
  `Object.prototype.toString.call(v) === '[object Array]' ? v : null`.
- **`!x.length` is NOT "x is empty".** `{}.length` is `undefined`, which is falsy — so a guard
  written `if (!opts.length) { accept; }` **fails OPEN** on that empty default, and let
  arbitrary free text into an enum for weeks. Check the shape first, then the length.
- **`|split` returned `false` in one test.** Do string work in lambdas.
- Timestamps arrive as epoch ms, a numeric string, *or* a date string. `Number()` on a date
  string yields `NaN`, `NaN` is falsy, and a guard on it silently skips the work. Use the
  `ms()` helper shape that `open_deal` documents.
- **A `precondition` aborts the stack.** Anything that must be recorded about a failure has to
  be written *before* it.
- **XanoScript has no mid-stack return** inside a conditional at the top level of some blocks
  — structure with a single branch rather than an early exit.
- **`db.del` deletes one row by field match.** For many, `db.query` then `foreach` + `db.del`
  by id.
- **`db.query` PROMISES NO ORDER.** Anything that reads back a row it just wrote must match on
  the FACT it wants, not on the first row whose id matches — see *Testing discipline*.
- **`foreach` syntax** is `foreach ($list) { each as $item { ... } }`.
- **Call another function** with `function.run <name> { input = {...} } as $x`.
- **`res_events.reservation_id` is nullable** (deliberately) — that is what lets a deletion
  audit event outlive its row. `res_documents` and `res_reservation_options` are **not**.
- **`is_active` on a lookup decides what a PICKER offers, never what a row already pointing at
  it resolves to.** Filtering the lookup put a retired phase's unreleased homes back on the
  market, and the same mistake was found twice more the same evening on types and variants.
- **Table xanoscript is a different dialect.** Descriptions are single-line `//` comments above
  `table name {` and above each column; columns are declarations
  (`text slug filters=trim|lower`, `bool is_active?=true`, `int? phase_id? { table = "x" }`).
  Read an existing table back with `getTable(include_xanoscript: true)` and copy its shape.
  **`updateTable` takes xanoscript and is far safer than `updateTableSchema`**, which rebuilds
  the whole schema from a hand-built array. Snapshot the rows first either way.
  A bool defaulting FALSE cannot be written as `?=false` — `''` is the stored form, and every
  false-defaulting `res_*` bool already looks like that. It is not damage.

---

## Traps added 30 Nov 2026 (change home, feedback, portal)

- **An agreed upgrade's key is `<reservation id>:<option slug>`.** `remove_reservation_option` (fn 87) finds the row by that key, so a fixture row with any other key cannot be removed and the call fails with an empty message. Cost a smoke run.
- **A lead linked to a reservation may move ONLY to its reservation's development.** `bulk_update_leads` (fn 199) refuses every other linked move. Change home moves the reservation first, then the lead follows through fn 199.
- **The snapshot has one builder: `build_unit_snapshot` (fn 323).** `create_reservation` calls it (so it now nests and is exercised over HTTP). Never re-map CMS unit fields anywhere else.
- **Change home is `change_reservation_unit` (fn 327) behind `POST staff/reservations/{uuid}/change-home` (ep 393).** The hold FOLLOWS the old state: a RES-TEST row that held nothing still holds nothing. Website writes for one home go through `set_cms_reserved_for_home` (fn 325); its PATCH machinery mirrors fn 320 (debt: fold 320 into 325).
- **Known GATE 1 mirrors, written in headers:** fn 327's option eligibility mirrors fn 85; its POST_DEPOSIT list mirrors fn 55's SUBS. Change one, change both.
- **Hard-coding Daniel's email in a Xano script is refused** by the privacy check. Read a recipient from an env var he sets himself (`FEEDBACK_EMAIL_TO`).
- **`error_type = "toomanyrequests"`** is valid in a precondition and returns a real 429.
- **Trip a rate limit without sending N emails:** assert the real call counted into its `res_rate_limit` bucket, then `db.edit` the bucket to its limit and expect 429.
- **A mutation only counts if it can change what is observed.** An id undefined in the fixture vanishes in `JSON.stringify`; a disabled button hides a removed guard. Make the fixture able to show the difference first.
- **Mutating a 30 KB XanoScript function live costs two full resends per mutation.** Extract the decision lambda into a Node harness (`new Function('$var', body)`) and mutate it there. Say it is local evidence, not the Xano engine.
- **`test-crm` (heartland-scripts) has been red on main since 20 Nov** (2 assertions). A PR's red `suites` there is not the PR's fault until that is fixed.
- **heartland-scripts can be pushed when attached with `add_repo` (access push)**, like heartland-sales. Embed repins are still a live-site change: a repinned draft ships with the next live publish by anyone.
- **`run.sh` takes about 4 to 5 minutes per 10 suites in the container.** Split full runs into three Bash calls under the 600 s cap.

## Xano MCP traps

- **The API-group parameter is `apigroup_id`, with no underscore** — `getAPI`, `updateAPI`,
  `listAPIs`, `getApiGroup`. Sending `api_group_id` fails with *"Unable to get successful
  response from executing tool"*, which names no field and looks exactly like a service outage;
  it was diagnosed as one for forty minutes and written into a doc as one. **When a call fails
  twice with a message that names no field, re-read the tool schema before forming any theory
  about the service.** Suspect your own call first, especially when the rest of the same
  service answers normally. (`runWorkspaceFunction` takes `name` and `input`, not
  `function_id`/`function_input`.)
- **`runWorkspaceFunction` cannot resolve nested `function.run`** — it fails with
  `Function does not exist: function:NNN`, indistinguishable from a bug in your code. Prefer
  making a shared resolver directly runnable; where calling one is the right trade (GATE 1),
  accept that the caller can only be exercised over HTTP. Endpoints nest fine.
- **It also reorders json input keys** — anything signature-sensitive must be tested over HTTP.
  **And it bypasses input parsing**, so it will accept an empty json array that no real caller
  can send. A three-state list input that works there is not proven (GATE 2b).
- **A token it mints is rejected by the live API.**
- **It sometimes reports failure on a successful run.** Verify against the database. On a
  dropped connection, check `updated_at` before retrying rather than assuming.
- To settle a nested-call question, create a temporary probe endpoint that makes the call, hit
  it with `WebFetch`, then **delete the probe**.
- **`addTableContent` / `updateTableContentItem` silently ignore the `content` object.**
  `updateTableContentItem` returns the row's PRE-UPDATE state and the change never lands.
  **`patchTableContentBulk` (`items: [{row_id, updates}]`) does work.** Read the row back.
  It is also the cheapest way to **break a guard on purpose** so you can watch it fire — where
  the classifier allows it; on `res_reservations` it does not.
- **`listAPIs` / `getTables` / `listFunctions` responses exceed the token cap.** They are saved
  to a file; parse with `python3 -c` rather than reading it. `getTables` with `search:` is the
  cheap way to find one table's id. **`listFunctions` with a `search:` term silently caps at the
  page size** and returns `nextPage: null` while omitting functions — pass `per_page: 100` and
  count the ids before concluding something does not exist.
- **`getApiRequestHistory` with `query_id` tells you whether an endpoint has live traffic** —
  worth checking before rewriting one.
- **`updateAPI` / `updateFunction` take the WHOLE script**, so a targeted edit costs two
  transmissions unless you compose the changed script directly in the call. For a large
  endpoint that is the cheaper path — and for a one-filter fix on a 110-line response literal
  on a live endpoint, often not worth the risk at all. Say so and leave it for the next edit.
- **Task schedules are `schedule = [{starts_on: <ts>, freq: <seconds>}]`**, and `freq: 60` is
  accepted. A `starts_on` in the future gives you a window before it first fires.
- Delete every `zz_`-prefixed fixture, probe and endpoint before finishing. Check with
  `listFunctions` `search: "zz"`.

---

## Webflow MCP traps

The embed tools nest deeply and guessing the shape costs five failed calls. The working forms:

```
data_element_tool > get_all_elements
  siteId, pageId, actions: [{ label, get_all_elements: {} }]
  # HUGE - one page tree can be 25k tokens. Only pull one to find an element id.

data_element_settings_tool > get_settings
  siteId, pageId, actions: [{ label, get_settings: {
    type: "query_settings",                       # or all_resolved_settings
    element_id: { component: <pageId>, element: <elementId> },
    queries: [{ key: "code" }] }}]

data_element_settings_tool > set_settings
  siteId, pageId, actions: [{ label, set_settings: { operations: [{
    element_id: { component: <pageId>, element: <elementId> },
    settings: [{ key: "code", static_text: { value: "<the whole embed>" } }] }] }}]

data_sites_tool > publish_site
  actions: [{ label, publish_site: { site_id, customDomains: [<id>, <id>] } }]
  # customDomains, NOT custom_domains - the latter returns "no valid domain id".
```

- `element_id` is an **object**, and for a page-level element `component` is the **page id**.
  Passing `component: ""` answers "Element not found", which looks like a missing embed.
- The loader embed is normally the **last child of Body**.
- **The Data API 429s easily** (60 rpm). On a 429 wait ~45 s rather than retrying.
- `data_pages_tool` has **no** `get_page_content`. Page head/footer code is
  `data_scripts_tool`; element embeds are the settings tool above. **A page's behaviour may live
  in neither the bundles nor a registered script** — the legacy ten-minute reserve timer is a
  bare IIFE in `/reserve/3`'s footer custom code, and `get_page_scripts` returns 404 for that
  page. Read the page before concluding a feature is missing.
- **Losing the Webflow MCP token does not lose Xano's `WEBFLOW_TOKEN`** — they are separate
  credentials, so CMS work through Xano keeps working when the MCP cannot see the site.

---

## Network from this session

**Check egress first; it changes.** On 20 Nov the container's curl reached the Xano API
(`/public/config` answered 200) and `api.github.com` worked for an attached repo. Earlier
sessions saw `cdn.jsdelivr.net`, `heartland.co.za`, `fonts.googleapis.com` and the Xano API all
fail with `CONNECT tunnel failed, 403`. One curl settles it. WebFetch reaches jsDelivr but gets 403 on the GitHub API.
`device_bash` needs a connected folder and usually has none.

**`git` over HTTPS is not blocked, and it answers better than the API:**

```
git ls-remote origin HEAD          # the newest sha, no clone
git fetch origin main
diff <(git show <sha>:<file>) <file>          # IDENTICAL or not
```

- **READING GitHub works; PUSHING works only for a repo attached with `add_repo`** (see Standing
  constraints; heartland-sales was on 20 Nov). For any other repo the container's git proxy answers
  *"not in this session's authorized repository set"*, and the shell on Daniel's Mac is a
  sandboxed VM with its own home — it cannot see `/Users/<him>`, `~/.ssh`, `~/.gitconfig` or
  the keychain, and has no `gh`. So a fresh clone there can commit but not push. **Daniel
  pushes. Do not go looking for a way round it.** What you CAN do from his Mac: clone, read,
  run the suites, and prepare a commit for him.
- **An endpoint's logic cannot be exercised over HTTP from here.** The substitute is a
  **reader-only function** carrying the same reads and logic, run with `runWorkspaceFunction`
  and checked against a hand-derived number. Mark any such helper as **not the authority** —
  and prefer making the REAL shared function directly runnable over writing a mirror of it,
  which is how four copies of the availability chain happened.
- **WHERE BOTH ROUTES ARE CLOSED, THE DELIVERABLE IS A COMMAND FOR DANIEL.** A function with a
  nested `function.run` cannot be run through the MCP, and the API cannot be reached from the
  container, so there is no way to exercise it here at all. Hand him one `curl`, say exactly
  what a correct answer looks like, and **record the thing as unproven until he replies**. He
  ran it three times on `claim_unit_hold`; each error moved further down the stack and each was
  a real defect. Expect that and say so, rather than presenting the first version as finished.
- **A suite inside Xano can reach the endpoints this session cannot.** `run_smoke_*` calls them
  over real HTTPS from inside the workspace, so "I cannot hit that endpoint from here" is a
  reason to extend a suite, not a reason to leave something unproven.
  - **The pattern:** log in as `smoke@heartland.co.za` with `$env.SMOKE_PASSWORD` (staff 9, a
    manager). Add a throwaway LD-TEST- or RES-TEST- fixture, call the endpoints, collect
    `{name, pass, got}` checks in one lambda, and delete the fixture last.
  - Run guards against a REAL row only as dry runs.
  - **A compact example:** `run_smoke_lead_edit` (fn 307). Its first run caught a real hole in a
    guard written minutes earlier.
- **`run_smoke_leads` refuses on its own gate** whenever a non-smoke team is attached to its
  development (Stellenbosch, since about 20 Nov). Change the data or move the suite; never loosen
  the check.
- **`fonts.googleapis.com` is refused from this container**, which is not cosmetic — it changes
  when the `load` event fires and therefore what a browser test measures. See *Fixture traps*.
- **The Bash tool caps at 600 s, which is less than a full `./tests/run.sh`.** Run the suites
  the change touches, and say that is what you ran.
- **WebFetch truncates a large file** (~185 KB on a 332 KB bundle), and a truncated file
  answers "no" to a string that is really there. Pick verification markers from the
  **stylesheet**, which is near the top.
- **WebFetch strips `<script>` tags** when converting to markdown, so it cannot tell you which
  bundle a published page loads.
- **WebFetch caches for 15 minutes.** Add a cache-busting param when re-checking.

---

## Testing discipline

**A green test is evidence of nothing until a mutation has made it red.** Every new assertion
gets a mutation; run them in batches and record any that cannot be caught rather than hiding
it.

Suites (Playwright + Chromium, or JSDOM for `test-editors`) in the repo at `tests/`:
`test-console-grid`, `-inv`, `-dev`, `-phases`, `-fields`, `-dash`, `-new`, `-newres`,
`-team`, `-theme`, `-types`, `test-editors`, plus `test-contract`. **~1,041 assertions as of
7 Sep.** The reserve and portal suites (`test-reserve`, `test-buyer-wired`, `test-portal`) are
still loose in `/tmp/hl/` and should be moved in next. **Run the neighbouring suites too** —
regressions surface there.

Server-side suites live in Xano: `run_smoke_tests`, `-writes`, `-types`, `-register`,
`-fields`, `-phases`, `-phase_delete`, `-reserve`, `-reserve_cycle`, `run_smoke_bulk_edit`,
with `run_smoke_all` behind `POST /admin/smoke` and a nightly `daily_smoke` task that runs the
read-only ones. `test-contract` grades the console's stubs against a generated shape file —
**paths and kinds only, never values**, because `/staff/reservations` carries buyers' names,
emails and addresses and the file lives in a public repo.

**WRITE THE SUITE BEFORE THE REFACTOR, NOT AFTER.** The `optionList` de-duplication was covered
by a new smoke suite built deliberately first, so the refactor had something to fail against. A
suite written afterwards only proves the code you just wrote agrees with itself.

**WHEN THE SUITE AND THE DESIGN DISAGREE, THE SUITE IS OFTEN RIGHT.** `run_smoke_fields` went
red asking to clear an enum's values with `options: []` and getting 200 instead of 400 —
against a fix that was already correct. The first hypothesis was wrong; an echo endpoint showed
an empty array cannot cross the HTTP boundary at all, and the DESIGN changed. Do not fix the
test to pass.

**CI IS THE AUTHORITY; A SESSION CONTAINER IS A SMOKE CHECK.** Say which one you are quoting.
This is not humility, it is a measured fact: six money assertions were green in a container for
a week and red the first minute they ran on a real Mac, because that container's Chromium has
no South African locale data. Quote CI, or say the run was local and what it therefore cannot
judge.

**THE BROWSER IS PART OF WHAT YOU ARE TESTING, AND IT WILL LIE ABOUT ITSELF.** The console pins
`en-ZA` in all three money formatters — `R 70 095 000,00`, space thousands, comma decimal. Whatever the formatter, the money the console shows or sends must use ordinary spaces (U+0020), never the U+00A0 that `en-ZA` emits: the rule is `heartland-rand-format`. A
Chromium built without that locale data formats it as en-US **and reports the locale as
supported while doing it**:

```
Intl.NumberFormat.supportedLocalesOf(["en-ZA"])  →  ["en-ZA"]
(700950).toLocaleString("en-ZA")                 →  "700,950"   ← en-US
(700950).toLocaleString("de-DE")                 →  "700.950"   ← correct
```

Not ICU stripped wholesale — that build is missing **en-ZA specifically** and falling back to
the `en` root. Node in the same container has full ICU and gets it right, so a check run in the
test process proves nothing about the page.

- **Assert the number, never the glyphs.** Strip separators and compare the figure.
- **`supportedLocalesOf` is not evidence.** Format a known value and read the result.
- **Make the environment assert itself.** `test-console-dash` carries a check that the browser
  really renders `1 234,50` for en-ZA. It is RED in the container — correctly, because that run
  cannot judge money at all — and green on a Mac and on GitHub's runner. A silent environment
  gap is what let six wrong strings live; a red line is the cure.
- **Where an expectation depends on locale, compute it the same way the code does.** The
  dashboard's month-name assertions already did this and were never affected. The pattern was
  one screen away from the money ones.

**MATCH ON THE FACT, NOT ON THE FIRST ROW.** `db.query` promises no order, and a suite that
writes the same row twice will read back whichever the database hands over first.
`run_smoke_types` failed once and passed on the next run with no code change: its `eventWhere`
helper returned the first `unit_variant_saved` event whose `variant_id` matched, and the suite
writes two of them — the create (`demoted_count 1`) and a later clear-an-override save
(`demoted_count 0`). The rule was already in that function's own header and the helper
implemented it only for `hard`. **A rule written down and half-implemented is a rule you do not
have.** The helper now takes a `want` predicate; use one for anything that can happen more than
once per run. A test that goes red at random is worse than no test, because people learn to
re-run it rather than read it.

**A test runner that cannot go red is worse than none.** `tests/run.sh` originally looked only
for the string `FAIL`, so a suite that died on a missing module printed a stack trace and the
run still ended *all suites green*. Exit status and a missing summary line both count as
failure now — **and that was verified by breaking a suite on purpose.** Whatever reports your
results, break it once and watch it complain.

**WHEN A MUTATION CANNOT BE MADE, SAY WHAT THE EVIDENCE ACTUALLY IS.** Where the classifier
blocks the write that would break a guard, extract the lambda into a local file and drive it
over synthetic rows — twelve rows covering every branch is a real test of the decision logic,
and honestly *not* a test of the `db.edit` beside it. Record which one you have, and run the
mutations against the local copy: three that go red are worth more than a paragraph of
reasoning.

**A suite must survive its own refusals.** One that dies mid-run leaves fixture rows in the
database, which is worse than no suite. Extract ids in a lambda (see the traps), and assert at
the end that the register is the size it was before the run.

**EXERCISE A GUARD WHERE IT HAS SOMETHING TO DO.** A run in which the guard had nothing to
protect is not a test of the guard. Break the thing on purpose — `patchTableContentBulk` makes
that one call — then run, and check that the guard fired AND said so in its report.

Fixture traps, each paid for once:

- **Anchor every query-param switch on `[?&]`.** `?cmsfail=1` contains `fail=1`.
- **Never use a fixed wait for a network round trip.** Use `waitForFunction` on the thing.
- **`page.goto()` resolves on the `load` event, and `load` WAITS FOR THE NETWORK.** It waits
  for the Google Fonts stylesheet the console injects, so a machine that can reach
  `fonts.googleapis.com` fires it hundreds of milliseconds later than one that cannot — and a
  fixed sleep afterwards lands on either side of a stub's delay depending on the network. Two
  boot-screen assertions passed in the container and failed on a Mac, and neither result said
  anything about the code. Use `waitUntil: "domcontentloaded"`, give the stub real headroom, and
  wait FOR the state. **The tell:** `getComputedStyle().height` returning `39%` where you
  expected pixels means the element is not being rendered — read that as "it is gone", not as a
  unit bug.
- **`textContent` reads a hidden element perfectly well.** Assert visibility with
  `getBoundingClientRect().height > 0` when the point is that something is *shown*.
- **A stub is a claim about the real thing and it can be wrong.** Mirror the server's actual
  refusals in it **and in the server's own order**, or a call that breaks two rules comes back
  naming a different one than production would. If the code calls `r.json()`, the stub must
  offer `json()` — the console's own `api()` helper uses `text()`, so stubs written for it lack
  it.
- **Recompute derived numbers in the fixture** rather than freezing them — a frozen total lets
  the console show a stale figure and the test still pass.
- **Fixture data must be self-consistent, because a guard may read the half you did not look
  at.** `dash.html` carried `attributes.aspect` as one value on all twelve homes while the
  resolved `field_values.aspect` alternated; the server's orphan check reads the raw bag, so
  that refusal would have been graded against data the grid never showed.
- **"It sent the right thing" and "it sent it once" are different claims.** Keep a POST COUNTER
  in the stub, not just the last body, or a busy-state assertion proves nothing. Read the
  counter BEFORE the first press — a fixture that counts on arrival will otherwise compare a
  number against itself and pass however many times the button was pressed.
- **Slow the RIGHT round trip.** An editor that closes when the write returns cannot be graded
  by slowing the re-READ — there is nothing on screen by then. Give the fixture a separate
  switch per direction.
- **A node an external module writes into must live OUTSIDE the region a render replaces.** A
  countdown drawn inside a container that `innerHTML` is reassigned on keeps ticking into a
  detached element, showing a frozen number that no assertion about state will catch.
- **Guard array access in assertions.** A crashed suite hides which assertion failed.
- Assert the **request body**, not just the screen.
- For each positive assertion, add its negative half. *A type edit moves every variant that
  inherits the figure* is only half a test; without *and does NOT move the one that overrides
  it*, a console ignoring the variant level entirely would pass.
- **A boolean the UI branches on needs BOTH values asserted, on real data.** A reader that
  always answered `true` looks correct on any single development.
- **When the server changes shape, change the fixture in the same session.** The register moved
  its figures from the variant to the type on 6 Sep; a fixture still seeded flat would have let
  the console read columns that no longer exist and gone green.

---

## Console conventions

- One IIFE, shadow DOM, `$` is `root.getElementById`. `BASE` is the Xano API root. No build
  step: the file pushed is the file that runs.
- **`root` is SHADOWED in places.** `panelWire()` rebinds it to the drawer element, which has
  `querySelector` but **no `getElementById`** — a call that works everywhere else throws there
  and takes the whole panel down with it. Check which `root` you are inside.
- **Two-layer theme tokens**: semantic CSS custom properties on `:host`, brand overrides as
  inline properties. `data-scheme="dark"` is stamped on the host.
- **A `@font-face` declared inside a shadow root is ignored.** Inject into `document.head`.
- **Gold `#bfa279` is 2.43:1 on white.** It is a FILL carrying `--brand-ink`, never text.
  Interactive text uses `--accent`.
- **Money is `toLocaleString("en-ZA", …)`, pinned, never the machine default** — a Heartland
  figure must read the same for every member of staff. Three formatters do this; keep them in
  step, and see *Testing discipline* for why a test must not assert the separators.
- Charts: funnel stages are **ordinal** — one hue in monotone lightness steps. Every chart has
  a table twin.
- Destructive controls: reason required, typed confirmation, role-gated in the UI **and** at
  the endpoint. `res_staff.role` is `sales | manager | admin`; Daniel is `admin`.
- **Hiding a control is never the enforcement.** Every gated endpoint checks for itself.
- **Three states, not two**, wherever a development can decide something: on, off, and
  following the default. Only the third survives a change to the default.
- Escape closes one layer per press, innermost first.
- A mode that changes what a write does (test vs production) **resets on every open** and is
  sent **only when true**, so a missing flag can never turn a real sale into a rehearsal.
- **Render from data, not from a hardcoded list.** Modules, settings, grid columns and filter
  facets all come from a registry the server returns, so adding one needs no UI code. This
  includes **whether a level is shown at all** — `phases_on` and `variants_on` are resolved
  server-side and read off the payload, never recomputed here.
- **An inherited value is a placeholder; a stored one is a value.** Where a figure can come
  from more than one level, the editor shows the resolved figure either way and says which
  level answered — and every box is sent on save, an empty one as `""`, so an inherited figure
  the person never touched is never silently promoted into an override.
- **A derived figure gets no input box.** The server refuses a value for it, so a box produces
  a 400 nobody can explain. Show it, and say what it is derived from.
- **A REFUSAL LEAVES THE EDITOR OPEN, WITH WHAT WAS TYPED STILL IN IT.** The server's message is
  an instruction to change something, and closing the box throws away the thing it is about.
  Only success closes an editor.
- **A DEADLINE THE PAGE COUNTS DOWN IS THE SERVER'S, NEVER THE DEVICE'S.** Read `server_time`
  beside the deadline, keep the offset, and count against that. At zero the page has learned
  that a deadline passed and nothing else — **ask the server what the state is now** rather than
  deciding locally. And fail OPEN: a countdown that did not load must never be the reason
  somebody cannot pay.
- **Tidiness is not an error.** Numbers the server keeps outside `is_clean` — redundant
  overrides, a stale stored column — get their own quiet panel, never the red one, or somebody
  goes looking for a break that is not there.
- **One editing form open at a time.** Two forms holding the same fields at different levels is
  how a person types into the wrong one.

---

