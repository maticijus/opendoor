# The rules

Open Door has 13 page rules and 4 file rules. This page lists each one: what it looks for, why it matters, which success criteria it maps to, and the fix.

Read these notes first.

- The criteria are from WCAG 2.2. **Which criterion a defect falls under is our judgment.** Another reviewer can map a defect to another criterion, or decide it is not a defect. Each finding in a result says `our judgment` for that reason.
- Every rule is fixed code in `rules/rules.js`. No model decides a finding. The rule ids, criteria and fix text are in the `CATALOG` object of that file. The fix text on this page is the same text a result prints.
- A rule reports a finding, a pass or "not checked". "Not checked" means the rule could not look: the state was not on screen, or the code or file was not there. A pass means the rule found no defect in what it saw.
- No rule tests what a screen reader says. Where a defect is about an announcement, the finding says so ("Screen reader output is not tested", or "Focus and announcement are not checked").
- Tests for the rules are in `test/rules.test.mjs` (source and file rules), `test/dom.test.mjs` (page rules on small pieces of markup) and `test/fixtures.test.mjs` (both fixtures in a real browser).

## Where each rule looks

| Evidence | What is read | Rules |
|---|---|---|
| seen in page | The live widget, in the states the browser run drives | D1 to D12, CONSENT |
| from source | The text of `runtime/ui.js`. It is matched against patterns and never run | D1 to D8, D10, D12, CONSENT |
| from public file | `agent-manifest.json` and the network file | F1 to F4 |

D9 (contrast) and D11 (author names) need a rendered page. With `--static` they are always "not checked".

## Page rules

### D1 Assistant replies are not announced

- **What.** The message list is in no live region (`role="log"`, `role="status"`, `role="alert"` or `aria-live`).
- **Why.** A change to the page that is not in a live region may not be announced. A reply or an error can then arrive without a sound.
- **Criterion (our judgment).** 4.1.3 Status Messages (AA).
- **Fix.** Give the message list `role="log"` in the first markup. Give error messages `role="alert"`. Keep one status element in the page and change only its text.

### D2 Agent cards cannot be used with the keyboard

- **What.** The agent cards are not `<button>` elements, and not focusable elements with `role="button"`. The detail reports how many of the cards are affected.
- **Why.** Tab skips a card that is not focusable, so a keyboard user cannot open the agent details.
- **Criterion (our judgment).** 2.1.1 Keyboard (A), 4.1.2 Name, Role, Value (A).
- **Fix.** Make each agent card a `<button type="button">`, so Tab reaches it and Enter or Space opens it. Put the agent state in the button text, hidden visually if needed.

### D3 The agent details panel is not a modal dialog

- **What.** The open details panel is not a named modal dialog. The rule judges the panel only while it is open.
- **Why.** Without a dialog role and a name, assistive technology may not tell the visitor a dialog opened. Focus can stay on the page behind it.
- **Criterion (our judgment).** 4.1.2 Name, Role, Value (A), 2.4.3 Focus Order (A).
- **Fix.** Build the agent details panel as a `<dialog>` opened with `showModal()`. Name it from its heading with `aria-labelledby`. Check that the close button has a name, Escape closes the panel and focus returns to the card.

### D4 Focus falls to the page when a card locks

- **What.** A form or choice card locks after a submit or a pick, and focus ends on the page body. The detail gives how many of the locks did this.
- **Why.** A keyboard user loses their place and starts again from the top of the page.
- **Criterion (our judgment).** 2.4.3 Focus Order (A).
- **Fix.** Before you disable the controls of a form or choice card, move focus to an element that stays usable, such as the card (with `tabindex="-1"`) or the chat input.

### D5 The partner window card has no group name

- **What.** The card that says a partner site will open its own window has no group role or no name.
- **Why.** A visitor who cannot see the card may not learn that it appeared and waits for an answer.
- **Criterion (our judgment).** 4.1.3 Status Messages (AA), 2.4.3 Focus Order (A).
- **Fix.** Give the partner window card `role="group"` and a name. Move focus to its title when it appears. Move focus to the chat input after the answer.
- **Limit.** The rule checks the role and the name. It does not check focus or the announcement.

### D6 Developer log rows cannot be opened with the keyboard

- **What.** A log row has hidden detail and nothing in it can take focus.
- **Why.** The detail is for mouse users only.
- **Criterion (our judgment).** 2.1.1 Keyboard (A).
- **Fix.** Build each log row that has hidden detail as `<details>` with a `<summary>`, so the keyboard can open it.

### D7 The developer toggle does not show its state

- **What.** The toggle has neither `aria-pressed` nor `aria-expanded`.
- **Why.** The state is then shown by looks only, so assistive technology cannot read it.
- **Criterion (our judgment).** 4.1.2 Name, Role, Value (A).
- **Fix.** Set `aria-pressed` (or `aria-expanded`, since it shows a panel) on the developer toggle each time its state changes.

### D8 Checkbox groups have no group name

- **What.** A group of checkboxes is not in a `<fieldset>` with a `<legend>`, and has no named group role.
- **Why.** Without a group name, the options "olives" and "basil" carry no sign that they belong to "Extras".
- **Criterion (our judgment).** 1.3.1 Info and Relationships (A).
- **Fix.** Wrap each group of checkboxes in a `<fieldset>` and put the field title in its `<legend>`.

### D9 The developer log text is too faint

- **What.** Text in the developer log is below the contrast minimum. The rule uses the `color-contrast` rule of axe-core on the log.
- **Why.** Faint text is hard to read for many people.
- **Criterion (our judgment).** 1.4.3 Contrast (Minimum) (AA).
- **Fix.** Give developer log text a contrast of at least 4.5 to 1 against its background. Style error text with a class whose colour fits that background.
- **Limit.** The rule runs only while the log is on screen.

### D10 The settings error is not tied to its field

- **What.** After a model error in the settings, the message has no live role, and the field lacks `aria-invalid` or `aria-describedby`.
- **Why.** A visitor who cannot see the message may not learn what went wrong.
- **Criterion (our judgment).** 4.1.3 Status Messages (AA).
- **Fix.** Give the settings message element `role="status"`. On an invalid field set `aria-invalid="true"` and point `aria-describedby` at the message.

### D11 Messages do not say who wrote them

- **What.** A chat message is not in a named group and does not start with "You:" or "Assistant:".
- **Why.** Who spoke is shown only by position and colour.
- **Criterion (our judgment).** 1.3.1 Info and Relationships (A).
- **Fix.** Start each chat message with text that names its author, such as "You:" or "Assistant:", hidden visually if needed.
- **Limit.** The rule accepts a named group or the English words "You:" and "Assistant:". A site in another language that names authors in its own words gets a finding.

### D12 The chat input has no label (borderline)

- **What.** The chat input has a placeholder and no `<label>`, no `aria-label` and no `aria-labelledby`.
- **Why.** The placeholder disappears when you type, and a placeholder is not a reliable name.
- **Criterion (our judgment).** 3.3.2 Labels or Instructions (A), 4.1.2 Name, Role, Value (A). The case is arguable, because a Send button sits next to the input. The rule marks the finding `borderline`.
- **Fix.** Give the chat input a `<label>` whose text stays the same during a turn. A visible label also helps sighted visitors; a visually hidden one fixes only the name a screen reader reads.

### CONSENT The consent card has no group name

- **What.** A consent card that waits for an answer (it asks before the assistant contacts another site) has no group role or no name.
- **Why.** The visitor must answer it. If it is not announced and focus does not move, a keyboard or screen reader user can miss it.
- **Criterion (our judgment).** 4.1.3 Status Messages (AA), 2.4.3 Focus Order (A).
- **Fix.** Give the consent card `role="group"` and a name from its title. Move focus to the title when the card appears, unless the visitor is typing elsewhere on the page.
- **Limit.** The page rule checks the role and the name. It does not check focus or the announcement.

## File rules

These read the public agent files. A result lists them as "from public file".

| Id | What | Criterion (our judgment) | Fix |
|---|---|---|---|
| F1 | A partner URL has no entry in `link_labels`, so the consent card has no name for it. | 2.4.6 Headings and Labels (AA) | Add a `link_labels` entry with a clear name for each partner URL. The consent card shows that name. |
| F2 | Two partners have the same name in `link_labels`. | 2.4.6 Headings and Labels (AA) | Give each partner its own name in `link_labels`, so the visitor can tell the consent cards apart. |
| F3 | A form field in the welcome widget has no title, so the label is the raw field key. | 3.3.2 Labels or Instructions (A), 2.4.6 Headings and Labels (AA) | Add a plain language title to each form field in the schema. Without one the visible label is the raw field key. |
| F4 | The welcome widget has no title. | 1.3.1 Info and Relationships (A), 2.4.6 Headings and Labels (AA) | Add a title to the widget, so its heading and its group name say what it is for. |

## What a pass does not mean

A passed rule means the rule looked and found no defect in the state it saw. A passed source rule means the code shows the repair, not that the repair works. See "Limits" in [README.md](../README.md).
