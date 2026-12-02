# Add Open Door to your site

This page walks through one example, start to finish: the upstream guesthouse site on your own machine. The same steps work for your site.

You need the Open Door repository with `npm ci` done, and a copy of the guesthouse example. [README.md](../README.md) shows both. Below, `opendoor` is the folder of the Open Door repository and `agentic-web` is the clone of upstream next to it.

[dropin/README.md](../dropin/README.md) describes the script: what each action does, what it patches, the CSP note and its limits. This page does not repeat it. Read it before you use the script on a real site.

## 1. Make a copy of the site

Work on a copy. Keep the clone unchanged. Run these in the folder that holds `opendoor` and `agentic-web`. If you made `my-site` with the README steps, skip to step 4.

```sh
cp -R agentic-web/examples/guesthouse_agentified my-site
cp opendoor/dropin/opendoor-dropin.js my-site/
```

## 2. Load the script

Open `my-site/index.html`. Add this line after the line that loads `site.js`:

```html
<script src="opendoor-dropin.js"></script>
```

The script must load as a classic script, after the page loads the assistant. Place it anywhere after that. It waits up to 30 seconds for the runtime.

## 3. Name the two actions

Open `my-site/agent-manifest.json`. Find `actions.agentTools`. Add the two names at the start of the list:

```json
"agentTools": ["check_assistant", "apply_assistant_fixes", "get_guesthouse_state", ...]
```

Keep the names that are already there. `dropin/README.md` says why this step is yours.

## 4. Serve the site and the stub model

The command line check below does this for you. The in-page way needs it. Open two terminals in the `opendoor` folder.

Terminal 1, the site:

```sh
node vendor/agentic-web/skills/agentify-website/scripts/serve_site.mjs ../my-site --port 8600
```

Terminal 2, the stub model. It needs no key:

```sh
node cli/stub-llm.mjs 8601
```

Both stay running. Stop each with Ctrl+C when you are done. Use any free ports.

## 5. Get findings

You have two ways. Use either.

### With the command line

In another terminal, in the `opendoor` folder:

```sh
node cli/opendoor.mjs check ../my-site --port 8610
```

It serves the folder itself. It drives the widget with its own stub model and prints the findings with their fix text. It exits with 1 when it found something. This run judges the page rules on the live widget. It does not call the drop-in. See [the command](../README.md#the-command) for the options and exit codes.

### From inside the page

1. Open `http://localhost:8600/` in Chromium or Chrome.
2. In the assistant, open "⚙ AI model settings" if it is not open yet. Then open "Advanced settings (optional)". Enter `http://127.0.0.1:8601/v1` in "Provider URL (optional)" and `gpt-4o-mini` in "Model (optional)". Type any text in "API key". Select "Save and start". The page reloads (`my-site/runtime/ui.js`: the `#ns-apply` handler calls `location.reload()`).
3. Open the browser console and run:

   ```js
   await window.OpenDoorDropin.ready;
   const check = [...__nsweb.engine.actions.entries.values()].find((entry) => entry.name === "check_assistant");
   (await check.execute({}, {})).findings.map((finding) => finding.id);
   ```

   The last line prints the ids of the findings, for this example, before you send a message, `["D1", "D2", "D7", "D11", "D12"]`. After a chat turn the list also holds D6 (`rules/rules.js`: D6 reads the developer log rows that a chat turn writes). The same call returns each finding's fix text. The rules that need a state the page is not in, such as an open form, report "not checked".

The stub model answers short text and never calls `check_assistant`. This page was tested with the stub model only.

## 6. Apply a patch, if you want one

`apply_assistant_fixes` patches the live widget for a short fixed list of ids. The visitor is asked first. A reload undoes every patch and your files do not change. The list and the details are in `dropin/README.md`. The real fix belongs in your site or runtime. The fix text of each finding says what to change. See [rules.md](rules.md).

## Let your assistant call Open Door

There is a second way that needs no script: your assistant asks Open Door as a partner site. The page `site-src/index.html` describes it and `vendor/agentic-web/skills/agentify-website/references/linking.md` has the steps. The steps on this page do not cover it, and it needs the address of a hosted Open Door.

## What this does not give you

It does not test what a screen reader says. Test with a screen reader as well. See "Limits" and "Known limits" in [README.md](../README.md).
