# Open Door

Open Door checks the assistant widget of an agentic website for accessibility problems. For each problem it gives the place, the evidence and the fix text.

An agentic website has an assistant built into the page. It follows the [agentic-web](https://github.com/cognizant-ai-labs/agentic-web) skill. Open Door has two parts:

- A command line check, `node cli/opendoor.mjs check`. It opens the site in a headless browser and reads its files. See [The command](#the-command).
- A drop-in script that lets the site's own assistant check the live widget. See [docs/add-to-your-site.md](docs/add-to-your-site.md).

The checks are fixed rules in `rules/rules.js`. No model decides a finding. The rules are listed in [docs/rules.md](docs/rules.md).

## Try it with no key

You need Node.js 22 or newer, git and a terminal. The check runs against a stub model that ships in this repository (`cli/stub-llm.mjs`). It needs no key. The check itself makes no outside call; steps 1 and 2 download from the network.

1. Get Open Door and its browser (the browser download is about 100 MiB):

   ```sh
   git clone https://github.com/maticijus/opendoor.git
   cd opendoor
   npm ci
   npx playwright install chromium
   ```

2. Get an agentic site to check. The upstream guesthouse example works. Keep it unchanged. Run this from the `opendoor` folder, so that `../agentic-web` sits next to it:

   ```sh
   git clone https://github.com/cognizant-ai-labs/agentic-web.git ../agentic-web
   git -C ../agentic-web checkout 1bf8022e00ad86284caf13094799be49f0708112
   ```

3. Run the check on the example folder:

   ```sh
   node cli/opendoor.mjs check ../agentic-web/examples/guesthouse_agentified
   ```

   The command starts the site, the stub model and a browser, all on loopback. It prints each finding with its fix text. It exits with 1 when it found something. At the pinned commit it reports 13 findings: D1 to D12 and CONSENT. No test runs this example.

## Add Open Door to the example

Open Door's drop-in script lets the site's own assistant run the check on the live widget. Add it to a copy of the example. Run these from the `opendoor` folder.

1. Copy the example and the script:

   ```sh
   cp -R ../agentic-web/examples/guesthouse_agentified ../my-site
   cp dropin/opendoor-dropin.js ../my-site/
   ```

2. In `../my-site/index.html`, add this line after the line that loads `site.js`:

   ```html
   <script src="opendoor-dropin.js"></script>
   ```

3. In `../my-site/agent-manifest.json`, add the two action names at the start of `actions.agentTools`. Keep the names that are there:

   ```json
   "agentTools": ["check_assistant", "apply_assistant_fixes", "get_guesthouse_state", ...]
   ```

4. Check the copy:

   ```sh
   node cli/opendoor.mjs check ../my-site --port 8610
   ```

   It exits with 1 and prints the same 13 findings as before. This run does not call the drop-in. To run the drop-in from inside the page, follow [steps 4 and 5 of docs/add-to-your-site.md](docs/add-to-your-site.md#4-serve-the-site-and-the-stub-model).

[dropin/README.md](dropin/README.md) lists what the script does and what it cannot do.

## The command

```sh
node cli/opendoor.mjs check <site folder or URL> [--json] [--static] [--allow-private] [--port N]
```

| Option | What it does |
|---|---|
| `--json` | Prints the result as JSON: `target`, `mode`, `findings`, `passed` and `notChecked`, plus `probes` after a browser run or `notice` after a static run. |
| `--static` | Reads `agent-manifest.json`, the network file and `runtime/ui.js`. It starts no browser and no model. It needs no Playwright install. It checks fewer rules than a browser run. |
| `--allow-private` | Allows a URL whose host resolves to an internal address (loopback, private, link-local, multicast or reserved). Without it the check refuses such a URL. A host typed as `localhost`, `*.localhost`, `127.x` or `::1` is always allowed. |
| `--port N` | The first of three loopback ports for the site, the stub model and a partner address. Default 8320. |

`node cli/opendoor.mjs --help` prints the same usage.

### Exit codes

| Code | Meaning |
|---|---|
| 0 | Something was checked and the rules found nothing. This is not a conformance result. |
| 1 | The rules found at least one problem. |
| 2 | Nothing was checked: the arguments are wrong, the target cannot be read or reached, or it has no assistant widget. With `--static` it also means no page rule could be judged, for example `runtime/ui.js` was not readable. |
| 130 | You stopped the check with Ctrl+C (SIGINT). |
| 143 | The check was stopped by SIGTERM. |

Example: `node cli/opendoor.mjs check site`, run in this repository, exits 0. `site/` is Open Door's own page. It applies its own repairs to the live widget (`site/page-fixes.js`).

Source: `cli/opendoor.mjs` and the exit code tests in `test/cli.test.mjs`.

### Targets

A folder is served on loopback. A URL is read as it is. The browser may reach only the site and the stub model. Every other request fails (`test/cli.test.mjs`, "the browser run reaches only the site and the stub model"). A URL host is looked up once and that address is kept for the run, so a name that changes its answer cannot move the check to an internal address (`cli/pin.mjs`). A host typed as `localhost` or `*.localhost` is not pinned. See Known limits.

## What a result means

A result has three lists.

- **Findings.** Each has an id, where it was seen, the evidence and the fix text. Evidence is "seen in page", "from source" or "from public file".
- **Passed.** The rule looked and found no defect.
- **Not checked.** The rule had nothing to look at. A state was not on screen, or a file was not readable. These are not passes.

The success criterion on each finding is our judgment. A criterion can be argued. D12 is marked borderline for that reason. See [docs/rules.md](docs/rules.md).

## Limits

- An automated check does not replace a test with a screen reader. The rules read the page, its code and its files. They never hear what a screen reader says. Test with a screen reader as well.
- A result lists what the rules saw at one moment. It is not a verdict. A clean result is not a conformance claim.
- Automated rules cover some success criteria and no more. Open Door checks the assistant widget, not the rest of your page.
- The rules know the agentic-web runtime. On a runtime they do not know, a rule reports "not checked", not "passed" (`rules/rules.js`, `checkRuntimeSource`).
- The browser run drives the widget with the stub model. States the site does not offer are skipped and named in the output.
- Tested in headless Chromium only (`cli/browser.mjs`, `test/helpers/drive.mjs`: both launch `chromium`).

## Known limits

These are open today.

- **A MUST of the spec is not met.** `conformance/MUST.md` lists one row as NOT MET: the spec says a redirect to a different origin is a new destination that needs consent (line 395). The runtime does not do that. A manifest that names its network file at a third origin makes the runtime fetch it with no consent card and no `allowed_peers` check. The steps that show it are in the row (M10). The runtime is upstream's. Open Door ships it unchanged except the two files named in `NOTICE`.
- **The static reader does not decode stacked encodings.** `--static` decodes one `Content-Encoding` value: `gzip`, `deflate` or `br`. A server that sends two, such as `gzip, br`, gives bytes the reader cannot use as text. The check then says `runtime/ui.js was read but is an unknown version` and exits 2. Raw deflate says `runtime/ui.js was not readable` and exits 2. Neither reports a page rule as passed. Use a browser run, or serve the file with one encoding (`cli/static.mjs`).
- **Saved keys share an origin.** The runtime saves a visitor's model key in `localStorage` for the origin that serves the page (`site/runtime/byok.js`). If other sites share that origin, a page on any of them can read the key. Serve an agentic site, and Open Door, from an origin of its own.
- **A peer fetch has no timeout.** The runtime reads a peer's manifest with no time limit, so a peer that never answers holds the turn until the visitor stops it (`conformance/MUST.md`, row 418 and M11).
- **The drop-in depends on a runtime debug object.** It reaches the runtime through `window.__nsweb.engine`. Upstream can remove it. See `dropin/README.md`, "Known limits".
- **A `*.localhost` target is not pinned.** The browser maps `*.localhost` to loopback itself. The file reader asks the system resolver on each request, so a resolver that answers such a name with another address can send those reads elsewhere. Type `127.0.0.1` instead (`cli/pin.mjs`).
- **One IPv6 prefix is read by its last 32 bits.** For an address in `64:ff9b:1::/48` the check takes the IPv4 address from the last 32 bits only. A gateway that puts it elsewhere can hide an internal address (`cli/pin.mjs`).
- **Open Door's own page has an open defect.** At 320 px wide the plain model error line sits above the screen, so a sighted visitor must scroll up to see it. The rules do not check this, so `check site` still exits 0.

## Run the tests

```sh
npm test          # unit and browser tests
npm run gate      # the full gate, including the spec section 6 tests
```

`npm run gate` needs the browser from step 1. The check list for each MUST of the spec is `conformance/MUST.md`.

## Licence

Apache License 2.0. See `LICENSE`. Copyright HEXENKRAFT s.r.o. `NOTICE` lists the work from other projects that this repository includes, with their licences.
