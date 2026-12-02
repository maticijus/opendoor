# Open Door drop-in

One script that adds two actions to a site's assistant widget:

- `check_assistant` runs the Open Door page rules on the live widget and returns the findings, with the fix text for each. It only reads.
- `apply_assistant_fixes` patches the live widget for the finding ids you give it. The ids must come from this list: `D1`, `D2`, `D4`, `CONSENT`. The runtime asks the visitor in its own dialog before anything changes. The dialog lists what each id does.

A patch affects the live page only. A reload undoes it. It does not change your site's files.

## Add it to a site

1. Load the script after the page loads the assistant, as a classic script:

   ```html
   <script src="https://example.com/opendoor-dropin.js"></script>
   ```

2. Add the two names to `actions.agentTools` in `agent-manifest.json`:

   ```json
   "actions": { "agentTools": ["check_assistant", "apply_assistant_fixes"] }
   ```

   Without this the assistant's model cannot call either action as a tool. It can still offer them as a button the visitor clicks, and the runtime asks the visitor first. The script does not add the names itself, because that would make them tools without the publisher's choice.

3. If the site sends a script CSP, allow the origin that serves the file in `script-src`. The script makes no request of its own.

`dropin/opendoor-dropin.js` is built from `rules/rules.js` and `dropin/dropin.src.js`. Run `npm run build:dropin` after you change either.

## What it checks

`check_assistant` runs the page rules. Each one is passed, a finding, or not checked (the state was not on screen). A clean result records what the rules saw on the page at that moment. It is not a conformance claim.

The patches:

| Id | What changes |
|---|---|
| `D1` | The message list gets `role="log"`. Error messages get `role="alert"`. |
| `D2` | Each agent card becomes a keyboard button: Tab reaches it, Enter or Space opens it. A focused card keeps focus when the runtime draws the cards again. |
| `D4` | When a form or choice locks, focus moves to it. |
| `CONSENT` | Each consent card gets a group role, a name from its title, and focus on the title when it appears. |

The script runs no text from a peer and inserts none as markup. The only page text it copies is a consent card's title, into `aria-label`, cut to 200 characters.

## What it cannot do

- It does not test what a screen reader says.
- It patches only the four ids above. Any other finding needs a change in the site or the runtime.
- Tested only in headless Chromium, against a scripted stand-in for the model.

## Known limits

- The script reaches the runtime through `window.__nsweb.engine`. The runtime's source calls that object a debugging aid, so upstream could remove it. If it does not appear within 30 seconds the script registers nothing, writes one console warning, and `window.OpenDoorDropin.ready` rejects. It does not retry later.
- The action is marked `irreversible` so that the runtime asks first, on the chat form path and on the model tool path. A reload does undo the patch. A script on the same page that calls the action's `execute` directly is not asked. It has the same trust as the page.
- `D4` counts only the locks after the patch. It tracks the last element that had focus anywhere on the page, so a click on bare page just before a lock can pull focus into the card.
- The `D1` alert patch matches a message that starts with a warning sign. A runtime that starts each message with a hidden speaker name will not match it. That runtime already marks its errors as alerts.
- The observers stay on for the life of the page, also when the runtime never appears.
