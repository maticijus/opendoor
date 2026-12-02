# MUST checklist

One row for each MUST in SPEC sections 2 to 5, at upstream commit `e4a8727` (Profile 0.2; 0.3 differs by links and typos). The spec is `vendor/agentic-web/docs/worldwide_agentic_web_mvp_spec.md`; the line number in the first column is the line of that file. `test/must.test.mjs` fails when a MUST line of the spec has no row here, or a row says OPEN.

Status values: TEST (an automated test proves it), MANUAL (a step below proves it), NOT OFFERED (the MUST applies to a feature Open Door does not offer), NOT MET (the runtime does not do it, with the steps that show it).

Run everything: `npm run gate`. Run one group: `npm run e2e:spec6`, `npm test`.

## Tests

| Id | Where | Name |
|---|---|---|
| S6.1 | `e2e/spec6/spec6.test.mjs` | Publish a two-agent HOCON network and a manifest from an ordinary HTTPS web host |
| S6.2 | `e2e/spec6/spec6.test.mjs` | Load and run that network in a browser with the site's published default router and model; if BYOK is offered, also demonstrate the user-selected path |
| S6.3 | `e2e/spec6/spec6.test.mjs` | Call an internal agent and at least one grounded capability through MCP or a registered local site action |
| S6.4 | `e2e/spec6/spec6.test.mjs` | After user approval, load an exact named network from a second origin and run it locally in the caller's browser |
| S6.5 | `e2e/spec6/spec6.test.mjs` | When a user key is active, show that the second site never receives it and cannot change the caller's router |
| S6.6 | `e2e/spec6/spec6.test.mjs` | Show that private context is absent at the peer unless a named field is explicitly allowed |
| S6.7 | `e2e/spec6/spec6.test.mjs` | Stop an invalid network, a composition cycle, an over-budget request, and a denied origin with visible errors |
| U1 | `test/must.test.mjs` | an action that does not answer in time has an unknown outcome and is not run again |
| U2 | `test/must.test.mjs` | an action is not run until the visitor has seen its origin and arguments |
| U3 | `test/must.test.mjs` | a coded-tool bundle whose digest does not match is rejected before it runs |
| U4 | `test/must.test.mjs` | a router that needs a key and has none stops the model call with a setup error |
| U5 | `test/must.test.mjs` | a stored profile with a key can be deleted |
| G1 | `scripts/gate.mjs` | `build_network.mjs site/open_door.hocon --check` (pinned upstream script) |
| G2 | `scripts/gate.mjs` | `check_partner.mjs` on Open Door's own network, with and without an origin |
| G3 | `scripts/gate.mjs` | the worker policy header on `runtime/sandbox-worker.js`, on loopback only (a static host cannot set it) |

The seven S6 tests use a stub model and a pizza-site fixture as the caller. Each has the two sites and the model log it needs in `e2e/spec6/harness.mjs`.

## Manual steps

| Id | Steps | You should see |
|---|---|---|
| M1 | `grep -nE "no-cors" site/runtime/*.js` and read `site/runtime/remote.js` lines 8 to 20 | no match; peers are read with a plain `fetch(url)` |
| M2 | Open `site/open_door.network.json` | instructions and schemas only, nothing secret |
| M3 | Read `async invoke` in `site/runtime/engine.js` (class `Session`) | it returns the agent result (text and presentation); the peer's own private context stays in its context |
| M4 | Open a caller, ask for a peer, read the card | Allow, Always allow, Decline; only a click on Always allow stops the card |
| M5 | `grep -n "_storedLink\|localStorage" site/runtime/engine.js` | caller-owned link bindings are written to the caller's browser storage, never to the peer |
| M6 | After a deploy: `curl -sI "$OPENDOOR_URL/agent-manifest.json" \| head -1` | an `https` URL and status 200 |
| M7 | Read `site/runtime/sandbox.js` (`new Worker`) and `site/runtime/sandbox-worker.js`; run `npm run gate` | the bundle source is fetched on the host side and runs only in the worker; the gate prints "runtime/sandbox-worker.js carries its Content-Security-Policy" |
| M8 | `ls site`; read `deployment` in `site/agent-manifest.json` | static files only, `"mode": "static"`, no forwarding endpoint |
| M9 | In a caller, open AI model settings | a "Delete setup" button |
| M10 | Serve a peer whose `agent-manifest.json` has `hocon` set to a URL on a third origin, ask the caller for the peer and allow the card; read the third origin's request log | the runtime fetched the file from the third origin with no card and no allowed_peers check |
| M11 | Read `fetchManifest` in `site/runtime/remote.js` | `fetch(url)` with no signal and no timeout |

## Rows

| Line | MUST | Status | Proof |
|---|---|---|---|
| 97 | The canonical representation MUST follow the Neuro SAN HOCON reference | TEST | S6.1: the network is written as HOCON, the pinned build script parses and checks it (`--check` exits 0), and the published file has the Neuro SAN shape (`tools`, `function`, `instructions`). |
| 101 | The published form MUST preserve the Neuro SAN data model | TEST | S6.1: the published network keeps both agents, their `function` and `tools` lists as written. |
| 101 | The published form MUST NOT depend on local includes, environment substitutions or publisher-only paths | TEST | S6.1: no `include` and no `${` in the published network. |
| 120 | A network MUST explicitly name fields that may pass downstream or upstream | TEST | S6.6: nothing crosses by default; with `allow.to_downstream.sly_data: ["shared"]` only `shared` crosses. Upstream: M3. |
| 127 | The runtime MUST fail closed and report unavailable capabilities clearly | TEST | S6.7: an invalid network, a denied origin and an over-budget call each end with a plain `Error from tool` or `Skipped` text and a trace row. S6.4: an unpublished name is refused with a message. |
| 128 | The runtime MUST NOT bypass browser security controls | MANUAL | M1: the runtime reads peers with plain `fetch`; no `no-cors` and no proxy. S6.4 shows the peer got only GET requests from the page. |
| 132 | The minimum interoperable network definition MUST be declarative data | TEST | S6.1: no tool of the published network has a `class` (no coded tool). |
| 133 | Published instructions and schemas MUST NOT be treated as a confidentiality mechanism | MANUAL | M2: Open Door's published network holds nothing meant to be secret; S6.1 reads it from another origin. |
| 186 | A conforming runtime MUST be usable from a normal web page | TEST | S6.2: the runtime loads and answers in a Chromium page served by a plain static host. |
| 186 | A conforming runtime MUST execute the published graph in JavaScript | TEST | S6.2 and S6.3: the agents of the network run as model calls from the page. |
| 204 | The runtime MUST validate arguments and show the user the destination and arguments before a write or irreversible operation | TEST | U2: bad arguments are refused before any question, the question carries origin and arguments, a decline runs nothing. Also `dropin/test/dropin.test.mjs`: the write action is irreversible, so the runtime asks once; an id outside the list is refused before any dialog. |
| 208 | Timeouts and disconnects after a write begins MUST be reported as having an unknown outcome | TEST | U1: an action that never answers gives receipt status `unknown` with "outcome unknown". |
| 210 | The browser runtime MUST NOT independently repeat a write whose outcome is unknown | TEST | U1: the write ran once. |
| 214 | Repeated invocation of the same agent MUST NOT, by itself, be treated as a cycle | TEST | S6.3: the helper is called twice in one message; both runs happen and no `composition_skip` or `composition_limit` is traced. |
| 238 | An interactive runtime MUST provide a consent mechanism governing contact with third-party origins | TEST | S6.4: a card appears before the first request to the second origin. |
| 239 | By default the runtime MUST identify the external origin and purpose and obtain approval before each contact | TEST | S6.4: the card names the origin and shows the request; a second message shows the card again; a decline sends nothing. S6.7: two calls in one message show two cards. |
| 241 | A relaxation of the default MUST result from an explicit user choice | MANUAL | M4: the only relaxation is the card's "Always allow" button. S6.4 shows the default asks every time. |
| 245 | If no exact match exists, the runtime MUST fail rather than select another published network | TEST | S6.4: `missing_net` is refused with "refusing to run a different network" and no agent of the peer's other networks runs. |
| 254 | Private context MUST NOT return through the result path except for permitted fields | MANUAL | M3: the peer result is the agent's text and presentation only. S6.6 shows what goes down. |
| 264 | A conforming runtime MUST be able to retrieve and instantiate the declarative network identified by a peer-network URL | TEST | S6.4: `peer_net` is fetched from the second origin and its agent runs. |
| 266 | Cross-origin artifacts MUST be published with appropriate CORS headers | TEST | S6.1: the manifest and the network file are read from another origin. Gate: `check_partner` checks the CORS headers of Open Door's own files (G2). |
| 267 | A runtime that supports coded-tool bundles MUST treat them as untrusted code and apply isolation and integrity controls | MANUAL | M7: the bundle runs only in the sandbox worker, and its policy header is checked by the loopback gate step (G3). U3 covers the digest. |
| 277 | The publisher MUST permit browser access to a network definition fetched from another origin | TEST | S6.1 and S6.4: the network file is read from another origin with no error. |
| 305 | A runtime-supplied binding MUST NOT modify the publisher's file | TEST | S6.4: the peer receives only GET requests, so nothing writes to it. The reference runtime keeps bindings in the caller's `localStorage` (M5). |
| 309 | Production deployments MUST use HTTPS | MANUAL | M6: the Pages site is HTTPS; `build_network --check` (G1) refuses a non-loopback http partner. The live check after deploy reads the HTTPS URL. |
| 322 | The publishing origin MUST permit retrieval through standard cross-origin controls | TEST | S6.1 and S6.4: a page on another origin reads the files. |
| 323 | Public artifact requests MUST NOT include the caller's private credentials | TEST | S6.4: requests to the peer carry no cookie and no authorization header. S6.5: the key is in none of them. |
| 350 | When BYOK is offered, the user MUST be able to select or enter the router base URL, model and credential | TEST | S6.2: the settings panel takes a key, a router and a model, and the next model call uses them. |
| 354 | A conforming runtime MUST NOT place the key in URLs, manifests, network specification, prompts, action arguments, traces, analytics or peer-site requests | TEST | S6.5: the key is in no URL, header or body to any site except the router, and in no prompt, chat text or trace event. |
| 359 | Router metadata in a peer manifest MUST NOT override the caller's active inference path | TEST | S6.5: the peer names another router and another model; the router saw no request and the peer's agent ran on the caller's router and model. |
| 363 | A BYOK forwarding endpoint MUST NOT substitute a publisher-owned provider key | NOT OFFERED | M8: Open Door is a static site with no forwarding endpoint, so the MUST has nothing to apply to. |
| 364 | Peer sites MUST NOT receive the visitor's credential | TEST | S6.5: no request to the peer or to any site but the router holds the key. |
| 368 | When the selected router requires a key, a missing key MUST stop the model call with a clear setup error | TEST | U4: no key gives "An AI provider key is required for ..." and no request is sent. |
| 373 | The user MUST be able to delete stored profiles | TEST | U5: a stored profile with a key is deleted and the key is gone from storage. The panel's "Delete setup" button calls it (M9). |
| 381 | Peer-network definitions MUST be treated as untrusted input to the caller's inference model | TEST | S6.4: the peer's answer reaches the caller's model as a `tool` message, not as a system or user message. |
| 388 | The runtime MUST NOT execute undeclared peer code | TEST | S6.4: no script of the peer is fetched; the peer declares no bundle. |
| 389 | A supporting runtime MUST execute a bundle only in the isolated Web Worker | MANUAL | M7. |
| 391 | When the manifest supplies an SRI digest, the runtime MUST verify it before execution | TEST | U3: a matching digest returns the code; the check runs before the code is handed on. |
| 391 | The runtime MUST reject the bundle if verification fails | TEST | U3: a wrong digest and an unsupported digest are rejected. |
| 394 | Before an unauthorized third-party contact the consent mechanism MUST identify the destination origin and the nature of the request | TEST | S6.4: the card names the origin and shows the request text. |
| 395 | A redirect to a different origin MUST be treated as a new destination under the same consent policy | NOT MET | M10: a manifest that names its network file at a third origin makes the runtime fetch it with no card and no allowed_peers check. The spec at 3.2 allows the redirect and the absolute URL; 5 says new destination. Carry to the upstream issue list. |
| 402 | Private-context fields MUST NOT pass from one network invocation to another by default | TEST | S6.6: with no allow rule the call to the peer carries no private field, and the private value is in no request and no prompt. |
| 415 | If a network, tool or action cannot be safely validated, resolved or authorized, or exceeds a limit, the runtime MUST NOT begin or continue it and MUST NOT represent it as successful | TEST | S6.7: the invalid network made no model call, the denied origin got no request, the second call to a peer was skipped, and each gave an error or `Skipped` text. |
| 416 | The failure MUST be reported to the invoking network | TEST | S6.7: the invoking agent receives the error as its tool result (the stub model repeats it into the chat). |
| 418 | A remote timeout MUST be reported as a failure or, where side effects may have begun, as an unknown outcome | MANUAL | M11: a failed fetch is reported as `Error from tool` (S6.7). The runtime sets no timeout on a peer fetch, so a peer that never answers holds the turn until the visitor stops it. Carry to the upstream issue list. |
