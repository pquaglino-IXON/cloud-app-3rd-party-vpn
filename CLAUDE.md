# Building IXON Cloud UI Components with Claude Code

This is a working guide for developing **IXON Cloud UI Components**, **Cloud Functions**
(backend components) and **Edge Apps** — written for Claude Code, but readable by humans.

It contains no credentials, no company or device identifiers, and nothing specific to one
environment. Everything environment-specific is a placeholder written like `{companyId}`, and
the first section tells Claude how to collect those from you.

Most of what follows is the non-obvious part: failure modes that produce **no error message**,
platform limits worth knowing before you design around them, and domain facts that are easy to
get wrong. The official docs at `developer.ixon.cloud` cover the happy path; this covers the
rest.

---

## 0. Claude: start here

Before running anything, work through this list with the user. Ask for what you need, when you
need it — don't front-load all of it if the task only needs part.

**Ask the user for:**

| What | Why | Where they find it |
|---|---|---|
| Company ID | Almost every API call needs it as the `Api-Company` header | IXON Cloud → Admin/Studio → company settings, or `GET /companies` |
| Portal URL | May be `portal.ixon.cloud` or a branded domain of their own | Their browser address bar |
| API base URL | The CDK has a default; some environments differ | Ask only if the default fails |
| API application ID | Sent as `Api-Application` alongside the bearer token | An application they have registered themselves — see `developer.ixon.cloud/docs/ixon-api-authentication` |
| Component template IDs | `cdk deploy` targets a template that must already exist | `GET /page-component-templates`, or created fresh (§5) |
| Whether they have the "Develop apps" permission | Registering and deploying templates requires it | Ask an admin on their account |

**If they use an API service account, its token is bound to one application.** A service
account rejects any other `Api-Application` with `Must be the one of the service account` — a
400 on *every* call, reads included. Ask for the application id that belongs to the service
account, and set it in the tooling rather than relying on a default: the UI Component CDK and
the Cloud Function workspace each ship their own, and both differ from it. `cdk build` is local
and works regardless; `cdk deploy`, `cdk publish` and the Cloud Function upload are what fail.
Service account tokens do not expire, so a 400 here means the application id, not a stale token.

**Never accept an access token pasted into the chat.** It would be written into the session
transcript verbatim and is then effectively leaked. Instead:

```
npx cdk login
```

**That command does not take a token.** It prompts for the user's e-mail address and
password, plus a one-time password if the account has 2FA (including SMS 2FA, where it names
the last digits of the phone number), then writes a **30-day** token to a local
`.accesstoken` file. So it is the user's own login, run by them, and there is nothing for
them to paste anywhere. A service account token, which does not expire, goes into
`.accesstoken` directly instead — again by the user, not through the chat.

For raw API calls, read the token from that file at call time — never echo it, never
inline it into a command you print back to the user, and never commit it.

**Confirm before every deploy.** `cdk deploy` and `cdk publish` write to a live company and take
effect immediately for real users. Ask each time; approval for one deploy does not carry to the
next. Treat this as a standing rule even if the user seems impatient with it.

**Ask what the user's role is.** Plenty of people doing this work read code fluently but don't
write it. If that's the case, explain changes in plain terms, work in small steps, and show
evidence that something works — a screenshot from the simulator, a measured DOM check — rather
than asserting it.

**Check the toolchain before the first build, not after it fails.** Run `node --version`
(and `python --version` / `docker --version` only if the task needs them, see §2). If Node is
missing or too old, say so plainly, point the user at `nodejs.org` for the current LTS, and
wait for them to install it rather than working around it. This costs one command and saves
the reader a build that fails with no usable message. Do the same for a task that turns out to
need Python or Docker: check when you know it's needed, not up front.

---

## 1. What these things are

| Thing | Runs where | Language | Purpose |
|---|---|---|---|
| **UI Component** | The user's browser, inside the IXON portal | Any web stack that compiles to a custom element (Vue, Lit, Svelte, plain JS) | A widget on a page, device card, or report |
| **Cloud Function** (backend component) | IXON's cloud | Python | Server-side logic, secrets handling, calls to third-party APIs |
| **Edge App** | On the router/gateway itself | Docker container | Local protocol work, buffering, anything needing to be on-site |

A UI Component can call a Cloud Function, but the link must be declared explicitly — see §9.

UI Components compile to **native custom elements, so everything lives inside a shadow root**.
That single fact explains most of the testing friction later in this guide.

---

## 2. Prerequisites

- **Node.js 20.19+ / 22.12+ or newer.** The CDK builds with Vite 7. Older Node fails the build
  with `✗ Build failed` and *no further message* — if you see that, check the Node version first.
- **Python 3.12.x exactly**, only if you're building Cloud Functions. The local ingress harness
  uses PEP 695 syntax, which is a hard 3.12 language requirement; 3.11 fails with a genuine
  `SyntaxError`, not a version pin you can override.
- **Docker**, only for Cloud Functions (the local harness starts a throwaway MongoDB for the
  Document Store) and for building Edge App images.

On a locked-down machine with no admin rights, the **embeddable Python distribution** is a
workable fallback when the installer won't run: extract the zip, uncomment `import site` in the
`pythonXXX._pth` file, then bootstrap pip with `get-pip.py`.

---

## 3. Workspace layout

A UI Component workspace looks like this:

```
<workspace-root>/
  cdk.config.json          # component registry: build input + deploy target per component
  .accesstoken             # created by `cdk login` — MUST be gitignored
  components/
    <component-name>/
      manifest.json        # version, sizing, configurable inputs
      <component-name>.vue # or .ts / .svelte / plain JS
  dist/                    # build output; emptied by `cdk deploy`
```

**Gitignore before your first commit:** `.accesstoken`, `*.accesstoken`, `.env`, `node_modules/`,
`dist/`, and `.claude/settings.local.json`.

That last one matters more than it looks. It records approved shell commands **verbatim**, so if
anyone ever ran a `curl` with a bearer token in it, the token is now sitting in that file. Scan
staged content before committing if you've touched ignore rules.

---

## 4. The manifest

```json
{
  "main": "pct-<name>.min.js",
  "version": "1",
  "sheetSettings":  { "defaultCols": 6, "defaultRows": 6, "minCols": 3, "minRows": 3 },
  "cardSettings":   { "minHeight": 100 },
  "reportSettings": { "defaultCols": 6, "defaultRows": 6 },
  "inputs": []
}
```

`sheetSettings` governs pages, `cardSettings` device cards, `reportSettings` reports. Include
only the ones the component supports — that's what decides where it can be placed.

**The valid top-level keys are exactly:** `main`, `version`, `sheetSettings`, `cardSettings`,
`reportSettings`, `inputs`.

**The schema is strict — unknown properties are rejected, not ignored.** This is worth
internalising because it's the opposite of how `?fields=` behaves on the API (§10), so the
probing technique that works there fails here. The build and zip both succeed locally, then the
upload dies server-side:

```
Body must include a valid manifest.json JSON file:
data must not contain {'yourExtraKey'} properties
```

Nothing is created when this happens, so a rejected deploy costs only a version bump to undo.

`inputs` entries take `key`, `type`, `label`, and optionally `placeholder`, `defaultValue`, and
`options` (each with `value` + `label`) for selections.

---

## 5. The deploy cycle

Run everything from the workspace root.

1. **Bump `version` in `manifest.json`.** Skip this and one of two things happens: the deploy is
   rejected with `version: Already exists`, or — worse, if you reuse a version that was never
   published — the portal keeps serving the old build with no error at all.
2. `npx cdk build <name>`
3. `npx cdk deploy <name>` — **only with explicit permission.** Uploads the version.
4. `npx cdk publish <name> --latest` — makes it the live version. A deploy without this changes
   nothing for users.

To register a brand-new component without using the Studio UI: `POST /page-component-templates`
with body `[{"name": "Display Name"}]` and the `Api-Company` header. The response gives you a
`publicId` for `runner.deploy.template` in `cdk.config.json`.

**`cdk deploy` empties `dist/`** as part of zipping. If a simulator is running, its bundle starts
404ing. Re-run `npx cdk build <name>` to restore it.

### Windows and PowerShell specifics

- **The working directory can silently reset between tool calls.** If `npx cdk` runs from
  anywhere other than the workspace root, npm helpfully downloads the *unrelated public AWS `cdk`
  package* and you get `Unknown command: deploy`. This is a confusing failure with a boring
  cause.
- **`npx` may fail on PowerShell's execution policy**, not on PATH:
  `npx.ps1 is not digitally signed. You cannot run this script on the current system.`
  Do not suggest changing the execution policy — it's a security setting. The `.cmd` shims aren't
  subject to it, so use the local shim by absolute path. This also permanently sidesteps the
  wrong-directory trap above, because it can never resolve to the AWS package:

  ```powershell
  Set-Location <workspace-root>; <workspace-root>\node_modules\.bin\cdk.cmd deploy <name>
  ```
- **`&&` is a parser error in PowerShell 5.1.** Any command you hand to a PowerShell user must be
  a single command with absolute paths — never `cd X && do-y`. Use `;` only when a failure of the
  first part is genuinely acceptable.
- `NativeCommandError` noise about a `DEP0190` deprecation warning is harmless. Read the tail of
  the output for the real result.

---

## 6. The simulator

```
npx cdk simulate <name> --port <port>
```

**Open the URL the simulator prints, not bare `localhost:<port>`.** The component is loaded from
a `?pct-url=` query parameter naming its bundle. Without it you get an empty grid, no error and
no console output — which looks exactly like a component that failed to mount. That URL is the
first line of the simulator's output.

**You can resize the component.** Drag it around the grid, grab a corner or edge and pull. Many
components are designed to be near screen-filling; don't mistake a cramped default tile for a
design constraint and start "fixing" a layout that was never broken.

**The mock API only resolves a handful of rels.** `AgentList`, `UserList` and most others are
absent, so live data never loads and you'll see `IxApiError: entry not found` in the console.
That's expected, not a regression. Test data-driven behaviour by injecting mock objects directly
into the component instance instead.

### Reaching into the shadow root

```js
function deepQuery(root, sel, results) {
  root.querySelectorAll('*').forEach(el => {
    if (el.matches && el.matches(sel)) results.push(el);
    if (el.shadowRoot) deepQuery(el.shadowRoot, sel, results);
  });
  return results;
}
const vm = deepQuery(document, 'pct-<name>', [])[0]._instance.proxy;
```

**Always `await vm.$nextTick()` between mutating state and reading the DOM.** Reading
synchronously gives false negatives — an element you just made visible will report as absent.
This causes wrong conclusions more often than any other testing mistake here.

### When the browser pane is hidden

The renderer stops compositing, and two things break in ways that waste real time:

- **`requestAnimationFrame` never fires.** `await new Promise(r => requestAnimationFrame(r))`
  hangs until the tool times out. Use `setTimeout` to wait for a render.
- **`getComputedStyle` can return stale values** that contradict the element's own inline style.
  For anything bound with `:style`, read `el.style.<prop>` instead, and check the stylesheet for a
  competing rule before believing a mismatch is real.

Screenshots can be flaky. Programmatic geometry and style checks are the reliable fallback.

---

## 7. Silent failure modes

The ones that cost the most time, because nothing tells you you're wrong.

**A component must declare `props: ['context']`.** The CDK passes the component
context in as a prop. Leave the declaration out and `this.context` is `undefined`, so
the first line of `mounted()` throws `Cannot read properties of undefined`. Because
the template usually does not reference `context`, the component still renders
perfectly — you get a form that looks right whose controls never enable, and nothing
on screen explains it. The only evidence is a `TypeError` in the browser console.
This is an easy one to ship by accident, so check it first when a component renders
but does nothing.

Two habits that would have caught it sooner. **Read the browser console before
theorising** — it named the fault immediately. And **do not verify a component by
injecting state by hand**: setting `serverId`/`agentName` on the instance to exercise
the UI stepped straight over the broken wiring and made every DOM check pass. Let the
component resolve its own data at least once, even if the simulator can only get part
of the way.
**Never bind `:class` on an element a third-party library manages.** Vue patches
`className` wholesale, so a reactive class on a map/chart container silently strips
every class the library added itself — `leaflet-container`, `leaflet-touch`, `leaflet-grab`
and the rest all vanished the first time a bound class changed. The map still *looked*
fine, which is what makes it nasty: the library's own container styling and touch
handling were simply gone. Put the reactive class on a wrapper element instead.

**A third-party stylesheet imported into a `scoped` block gets rewritten and breaks.**
Vue adds its scope attribute to the selectors, so `.leaflet-container { overflow: hidden }`
stopped applying and map tiles painted outside the component. Give the library's CSS its
own unscoped `<style>` block and keep your own rules scoped. Two style blocks in one SFC
is fine.

**`getBoundingClientRect` is the wrong tool for checking overflow.** It reports geometry
regardless of clipping, so tiles correctly hidden by `overflow: hidden` still measure as
outside the box. This produced a confident false positive; only a screenshot settled it.
Measure for layout, look for clipping.
**Vue ignores template references starting with `_`.** `@scroll="_onTableScroll"` binds
*nothing* — no warning, no error, no hint. Vue 3's render proxy treats underscore-prefixed keys
as internal. Underscore methods are fine when called from JavaScript, never from a template.

**`context.inputs` is not reactive.** Manifest inputs are read once at first render. Mutating
them at runtime does nothing, and a computed that reads them keeps its cached value forever.

**The portal's grid item has a CSS transform.** So `position: fixed` anchors to the widget rather
than the viewport. Centre overlays and dialogs against the component itself.

**Unknown field names in `?fields=` are silently dropped** rather than erroring — which makes
probing a legitimate way to discover the API, but also means a typo just quietly returns less
data. A `405` is not a meaningful signal either; a deliberately bogus endpoint returns one too.

**The Document Store’s `find()` takes its filter positionally, `find_one()` by keyword.**
The docs give both as `find(filter_map: Mapping)`, but `find(filter_map={...})` raises
`Cursor.__init__() got an unexpected keyword argument 'filter_map'` — it forwards
straight to pymongo, whose parameter is `filter`. `find_one(filter_map={...})` does
accept the keyword, so the two are genuinely inconsistent. Call `find({...})`
positionally and it works. Also note `find()` has no sort or limit, so ordering and
trimming happen in Python.
**A Cloud Function missing an API scope reports `Invalid form of authorization`.**
Not "forbidden", not "scope", nothing naming the resource. A deployed function's
access token cannot call IXON API resources until the scope is granted per template
under Studio > Cloud Functions > <template> > API Access, and scopes are **per
template** — granting WebAccess to one component grants nothing to the next. Local
development bypasses the check entirely, so this is a failure that appears only in
production. Seen for real on the Device Location template: the function published
fine and `gps.location` returned that message until the WebAccess POST scope was
granted. `accessTokenScope` on the template shows what is granted
(`{"WebAccess":["POST"]}`), and it is *not* derived from the code — it stays null
until somebody sets it.
**Component templates can be created through the API but not deleted through it.**
`DELETE` answers 405 on both the single resource and the list, and the reference has no
DELETE for page or backend component templates at all — only for their configs and
versions. So anything scripted has to be tidied up in the Studio UI. `PATCH` on `name`
does work, which is a usable fallback: rename a leftover to sort it out of the way.

That contrast is worth remembering on its own. The same `PATCH` endpoint accepts `name`
and silently ignores `version`, returning `200 success` either way. A success from this
API is not evidence that anything changed — read the value back.
**A Cloud Function bundle needs at least two Python modules.** Bundle a single
function file on its own and the upload returns success with a `readyTime`, the
version appears in the Studio, and it then never finishes provisioning —
`publishedOn` stays null, the template keeps no configured version, every call
fails with *"Component should have a version configured"*, and the component log
endpoint returns `503 Not available` rather than an error. Nothing reports the
failure. Adding any second module makes the identical code provision in about two
minutes. If you are splitting functions across components for least privilege,
give each bundle a companion module.

**The upload response’s `readyTime` is an estimate**, several minutes ahead of
reality. A healthy version publishes well before it. Poll the version’s
`publishedOn` instead.

**Publishing a Cloud Function is automatic, and there is no API call to force it.** The upload
both deploys and publishes; the version goes live on its own, typically about two minutes later.
Until it does, calls fail with `Component should have a version configured`.

Do not try to set the active version by hand. `PATCH /backend-component-templates/{id}` with a
`version` field returns `200 success` and does nothing, because the API silently drops unknown
properties — the same behaviour as `?fields=`, and a convincing trap. There is no version field in
that schema, `PATCH` on the version resource itself is `405`, and discovery exposes no publish
relation for backend versions. Wait and re-read the version's `publishedOn` instead. If it is
still null after several minutes, provisioning genuinely failed — check the bundle has at least
two modules (above) before looking anywhere else.

**A UI Component must be explicitly linked to its Cloud Function.** Deploying both isn't enough —
the component's template needs the backend component attached, or the call fails at runtime.

---

## 8. The component picker's group headings are fixed

Custom components always appear under **Custom**, and that cannot be changed.

There are exactly six global categories, from `GET /page-component-template-categories`:
Info (order 10), Remote Access (20), Historical Metrics (30), Live Metrics (40), Layout (50),
Custom (60). The endpoint is GET-only, and `?fields=*` returns just `publicId`, `name` and
`order` — no company field, so they aren't per-company. `category` is readable on a template but
absent from the `POST`/`PATCH` body, so a component can't be moved between groups, and there's no
manifest key for it either (§4 — it's rejected outright).

Only the component **name** is yours. A naming prefix is the only way to make a related set read
as a set.

---

## 9. Calling the API

- Headers: `Authorization: Bearer <token>`, `Api-Application: {applicationId}`, `Api-Version: 2`,
  and `Api-Company: {companyId}` for anything company-scoped.
- **Company-wide list endpoints page by a `publicId` cursor** (`moreAfter` in the response), not
  offset/limit.

| Need | Call |
|---|---|
| Company theme | `PATCH /companies/me` with `{"branding":{"theme":{...}}}`. The `/companies/{id}/branding` rel is GET-only and 405s. |
| Register a UI Component | `POST /page-component-templates` (needs `Api-Company`) |
| Register a Cloud Function | `POST /backend-component-templates` (needs `Api-Company`) |
| Trigger a firmware upgrade | `POST /agents/{agentId}/firmware-upgrade`, body `{"file":{"publicId":"{fileId}"}}` |
| Latest available firmware | `type.latestFirmwareFile` on an Agent query — `code` is the bare version, `name` the label. No extra call needed. |
| Firmware release date | The `notes` field on `GET /agent-types/{agentTypeId}/files`. There is no dedicated date field. |

### SDK bits worth knowing

The component context exposes VPN control directly — `context.toggleVpn(agentId)`,
`context.showVpnStatusDetails(agentId)`, `context.vpnClientStatus`, and an
`onvpnclientstatuschange` **setter**. Use these rather than reimplementing against the local VPN
client's HTTP API; it's far less work and it stays supported.

One trap: `context.testVpnAccess(agentId)` resolves the agent from the *portal's own store*. A
company-wide component that fetches its own device list never populates that store, so the check
returns false for every device and your buttons silently vanish. Symptom: buttons appear only
after visiting another page first, then disappear again on refresh. Gate on something you control
instead — for example whether the device is online.

---

## 9b. Reaching a device's own local API

Edge gateways expose a local HTTP API on themselves — position, connection status, system
info, Docker, SMS on hardware that supports it. **None of it has a cloud-side endpoint**, so
the only route from the cloud is HTTP WebAccess, which proxies to a configured HTTP server on
the device over the VPN tunnel it already holds open.

**This cannot be done from the browser.** The WebAccess session is on a different origin, so a
JSON request triggers a CORS preflight the gateway will not answer, and its two session
cookies are third-party — blocked by default in several browsers. Do it in a Cloud Function,
where neither restriction applies.

The flow, with the details that differ from the docs:

1. `POST WebAccess` with `{"server": {"publicId": "{httpServerId}"}}`. The reference says
   `data` is an array; the live API returns an **object** with a `url`. Accept both.
2. That URL carries a `_webaccess-otp` query parameter, **not** the `auth=` the integration
   guide shows. Fetch it: it 302s and sets `_webaccess-affinity` and `_webaccess-token`.
3. Replay both cookies on the real request. A cookie jar does steps 2 and 3 for you.

**Any method passes through, POST included** — the docs only describe the GET flow, but the
proxy is generic. And these `/api/v1/...` endpoints need **no gateway login**: `GET /` on the
same session returns the gateway's own login page while the API still answers.

Two things to plan for. The device must have an **HTTP server configured** pointing at its own
web interface, and the component finds it by *name* — so make that name a component input and
list the servers the device actually has when it does not match. And the Cloud Function needs
the **WebAccess scope granted per template** (see above), which is the failure that only shows
up in production.

Hardware support varies sharply by feature and firmware — GPS, for instance, is limited to
certain cellular variants on recent firmware, and returns all-nulls with HTTP 200 when there
is simply no satellite fix. Treat an all-null success as a normal state to render, not an
error, and check the support article for the feature before promising it works on a fleet.

---
## 10. Platform limits to design around

**There is no scheduler.** Cloud Functions run only when called; nothing in the platform fires on
a timer. Scheduled or recurring behaviour needs an external clock, which is usually a dealbreaker.
Say so up front rather than designing around it and discovering it late.

This constrains the *platform*, not a component: polling inside an open browser tab is fine, and
is how things like a self-resolving progress badge work.

**There is no way to ask whether a firmware upgrade finished.** The upgrade endpoint returns a
bare acknowledgement, and there's no companion GET for status or progress. The only completion
signal is the device reporting a higher firmware version after it reboots — which means polling
the ordinary Agent list. A *failed* upgrade returns on the old version and is indistinguishable
from one still running; only elapsed time separates them, so never report failure as a certainty.

---

## 11. Domain knowledge that's easy to get wrong

### Firmware versions are only comparable within a device family

| Family | Scheme |
|---|---|
| IXrouter2 | `2.x` |
| IXrouter3 | `3.x` |
| SecureEdge | began at `5.x`, then switched to `year.month` — so `2026.06 > 2026.02 > 5.9` |
| IXrouter1, all IXagent flavours (Docker, Debian, Windows, Wago) | never report firmware at all |

Classify by `type.name`, **not** by parsing the version string. Within any one family a plain
segment-wise numeric compare is correct. Exclude the non-reporting families from firmware views
rather than showing an empty bucket.

### Firmware version and connection state arrive at different times

A device reports its new version the instant it checks in after rebooting — often a minute or
more before its VPN/configuration session is re-established. Anything that stops refreshing the
moment the version matches will freeze the row showing an online device as offline: grey
connection dots, stale last-seen, a disabled connect button. Keep polling until the device is
both upgraded *and* online.

### Modbus data source variables

- Addressed as `<function code>.<register>`, so `3.0` is holding register 0 and `3.10` is holding
  register 10. **Addressing is zero-based.**
- CSV export columns: `Identifier,Name,Address,Type,Width,Signed,Max string length,Factor,Unit`.
  `Type` is one of `bool` / `int` / `float` / `str`; `Width` one of `8` / `16` / `32` / `64`.
- **Registers hold integers, so decimals travel as scaled ints** with `Factor` doing the
  conversion in the cloud — `572` with factor `0.1` is 57.2 °C. Setting `Type` to `float` makes
  IXON read the register bytes as IEEE-754 and return nonsense.
- **Byte order for 32-bit variables is a per-data-source setting** (`ABCD`, `CDAB`, `BADC`,
  `DCBA`), not fixed platform behaviour. `CDAB` puts the low word first. A mismatch produces a
  value that is an exact multiple of 65536 — a counter reading `52690944` instead of `804` — with
  no error anywhere. That exact multiple is the diagnostic. Comparing against a live re-read is
  *not*, because a moving counter defeats the comparison.

### A data source carries more variables than you put in it

IXON adds its own `cloud-logger-error-message`, addressed `__cloudlogger_error_msg__`, so a source
with 3000 imported variables reports 3001. **That variable is where the logger reports its own
faults, so read it first when logging stops** rather than assuming the device or the data source
is at fault. It also means a count is not a clean check that an import succeeded — compare
addresses, not totals.

### Volume

3000 variables and 3000 tags on one data source import without complaint, and a gateway serves
3000 contiguous holding registers happily — a tick recomputing all of them costs roughly 16 ms,
and reading the block takes 24 requests. Whatever the real ceiling is, it's above 3000.

### Retention is a fixed set of values, not free-form

`7d` and `260w` are accepted; `1w` is **rejected**, even though it's the same seven days. Don't
infer that a unit is valid because it appears in some other accepted value.

---

## 12. Edge Apps

Two deployment routes, and they need different things.

**One device, by hand:** push an ARM64 image to the device's own registry over plain HTTP, then
create the container in the device's local web interface. **Containers cannot be edited after
creation** — there's no PATCH — so changing a port or an env var means delete and recreate. Same
for picking up a new image: the device resolves it at creation time, so a re-push alone does
nothing. Set a restart policy or it won't survive a reboot.

**A fleet, via Edge App Management:** a workspace holding `compose.yaml`, bundled and uploaded by
`edge-app-cli` (itself a shell wrapper around a Docker image, so it needs the Docker socket).

**The bundle contains only `compose.json` — no image layers.** Each device pulls the image
itself, so the image must live in a registry **the devices** can reach. This is the single most
common Edge App mistake: a registry address that resolves fine from your laptop can be
meaningless on the device. In particular, the device's own local registry address will
*validate cleanly* from a laptop that can reach one device, then fail on deployment, because that
address resolves to each device's own empty registry. **A green `validate` is not evidence the
image is reachable from a device.**

For a private registry, credentials go in **two** places: a `registry_credentials.json` beside
`compose.yaml` for the CLI, **and** in the Cloud under Studio → Developer → Edge Apps → the
cogwheel at top right. Miss the second and devices pull anonymously.

**A device pulling anonymously logs `denied: access forbidden`**, which reads like
"authenticated but not permitted" and is not — it's what a registry returns when the *token
exchange* is refused, before the manifest is ever requested. A genuinely unauthenticated manifest
fetch says `UNAUTHORIZED: authentication required` instead. Reproduce the flow before blaming
token scopes.

Prefer a **public** image for anything with no secrets in it. Note that Docker Hub personal
access tokens are **account-wide, not per-repository**, so a private repo there means handing
every deploying device a token that can read every private repo on the account. Also: a
`docker push` to a name that doesn't exist yet creates the repository **public** by default —
create it deliberately if it must stay private.

**Edge Apps are scoped by the `Api-Company` header**, so an app uploaded to one company is
invisible to another no matter how public the image is.

Resources are less tight than the "32GB eMMC / 5GB user space" datasheet figure suggests on a
device with the SSD option — one reported a 125 GB Docker data root, with container memory capped
at 3 GB.

---

## 13. Conventions worth adopting

- **Small steps, with evidence.** Change one thing, verify it in the simulator or with a measured
  DOM check, then move on. The silent failure modes in §7 make big unverified batches expensive.
- **Derive colour and ordering from the whole dataset, not the filtered view.** Otherwise every
  filter repaints the chart and users lose their place. Rank once, globally, then filter.
- **Put durable knowledge in the repo, not in a session.** A `CLAUDE.md` at the repo root travels
  between machines and sessions; Claude's per-machine memory does not.
- **Prefer the SDK over reimplementation.** Several things that look like they need custom API
  work (VPN control, time-range handling, theming) are already on the component context.

---

## 14. Glossary

| Term | Meaning |
|---|---|
| Agent | A device (router / gateway) in the IXON Cloud |
| Template | The registered container for a component; versions are deployed into it |
| Publish | Promoting an uploaded version to be the live one |
| Rel | A named API relation the SDK resolves to a URL |
| Data source | A protocol connection on a device (e.g. Modbus) holding variables |
| Variable | One address read from a data source; a **tag** is its logged history |
| Sheet / card / report | The three placements a UI Component can support |

---

## Appendix: what was deliberately left out

This file is meant to be shareable, so it contains no access tokens, company IDs, device or agent
IDs, template IDs, application IDs, user names, internal hostnames, or private registry addresses.
Placeholders like `{companyId}` and `{agentId}` mark where your own values go.

If you extend this file, keep it that way — and if you paste real request captures in while
working, strip identifiers before committing.

## Cloud Function scopes, closed endpoints and credentials

**`accessTokenScope` is settable through the API — it is not a Studio-only step.**
It is in the documented `PATCH /backend-component-templates` body, so a scope can be
granted with `[{"publicId": "…", "accessTokenScope": "{\"WebAccess\":[\"POST\"]}"}]`
and read back to confirm. Earlier notes here said it had to be done by hand in
Studio > Cloud Functions > API Access; that was wrong and cost two round trips.
It still is not derived from the code — it stays null until something sets it.

**Not every local-API endpoint is open, and a closed one answers HTTP 200 with the
login page.** The documented endpoints need no gateway login. Others require one, and an
unauthenticated request gets a **200 carrying HTML** rather than a 401 or a redirect. A
probe that only prints the status code reads that as success, and anything built on it
would show empty data forever. Check the body starts with `{`, not `<`, before trusting
any of it.

**Credentials a Cloud Function needs belong in its encrypted configuration**, not in the
code, a component input, or a return value. Set them in the Cloud UI (Admin > Apps >
the function > More options > Settings), read them with `context.config[...]`, and mark
the sensitive ones Secret under Studio > Cloud Functions > Confidentiality so only the
function can read them back. This is the whole reason Cloud Functions exist for work a
component cannot be trusted with — never ask the user to paste the value.
