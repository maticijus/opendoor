// Open Door page script. The runtime in runtime/ is a copy that the tests pin, so the
// accessibility repairs it still needs are made here, on the live page, as attributes
// and key handlers. The only text added is a hidden speaker name before a chat message.
// No text from a peer is read, except a consent or partner card's own title, which
// becomes its name.
// Repairs that follow the fix text of their rule: D5 (focus), D11 (speaker text).
// Repairs that are ARIA substitutes, which the rules accept: D3 (role dialog, not
// <dialog>), D6 (role button, not <details>), D8 (role group, not <fieldset>), D12
// (aria-label, not <label>). D7 and D10 use ARIA state and live-region attributes.
/**
 * Repairs for the runtime's widget that its source does not make.
 *
 * install() watches the assistant mount and repairs each element as the runtime draws it.
 * apply() is one pass and is safe to run again: it writes an attribute only when the value
 * differs, so the pass never wakes its own observer.
 */
export class PageFixes {
  /** The speaker names for D11: the runtime marks a message with these classes. */
  static SPEAKERS = { user: "You", bot: "Assistant" };

  /**
   * Set an attribute only when it differs.
   *
   * :param element: The element.
   * :param name: The attribute.
   * :param value: The value, or null to remove the attribute.
   */
  static set(element, name, value) {
    if (value === null) {
      if (element.hasAttribute(name)) {
        element.removeAttribute(name);
      }
    } else if (element.getAttribute(name) !== String(value)) {
      element.setAttribute(name, value);
    }
  }

  /**
   * Run one pass over the mount.
   *
   * :param root: The assistant mount, #agent-app.
   * :param doc: The document.
   */
  static apply(root, doc = document) {
    const set = PageFixes.set;
    const text = (element) => (element?.textContent || "").replace(/\s+/g, " ").trim();
    // The message list scrolls, so the keyboard needs to reach it, and it needs a name.
    const list = root.querySelector("#ns-msgs");
    if (list) {
      set(list, "tabindex", "0");
      set(list, "aria-label", "Chat messages");
    }
    // D12: the chat input has a name that stays the same during a turn.
    const input = root.querySelector("#ns-input");
    if (input) {
      set(input, "aria-label", "Message to Open Door");
    }
    // D7: the developer toggle says whether the trace is shown.
    const toggle = root.querySelector("#ns-devtoggle");
    if (toggle) {
      set(toggle, "aria-pressed", toggle.classList.contains("on"));
    }
    // D10: the settings message is a live region, and a model error is tied to its field.
    const hint = root.querySelector("#ns-profile-hint");
    const model = root.querySelector("#ns-model");
    if (hint) {
      set(hint, "role", "status");
    }
    if (hint && model) {
      set(model, "aria-describedby", "ns-profile-hint");
      set(model, "aria-invalid", hint.classList.contains("warn") && /model/i.test(hint.textContent) ? "true" : null);
    }
    // D11: each chat message starts with hidden text that names its writer. A consent card
    // has its own name below.
    for (const message of root.querySelectorAll("#ns-msgs > .ns-msg")) {
      if (message.matches(".ns-consent, .ns-turn-status")) {
        continue;
      }
      for (const [className, name] of Object.entries(PageFixes.SPEAKERS)) {
        if (message.classList.contains(className)) {
          PageFixes.speaker(message, name);
        }
      }
    }
    // D5: a partner window card is a named group, focus goes to its title once, and when
    // the buttons are replaced by the answer, focus returns to the chat input, or to the
    // title while the runtime has the input disabled (as runtime/ui.js does for consent).
    for (const card of root.querySelectorAll(".ns-action-window")) {
      const title = card.querySelector(".ns-consent-title");
      if (title && card.querySelector(".ns-consent-actions")) {
        set(card, "role", "group");
        set(card, "aria-label", text(title));
        PageFixes.focusTitle(card, title);
      } else if (card.dataset.focusDone && !card.dataset.answered) {
        card.dataset.answered = "1";
        const active = doc.activeElement;
        if (!active || active === doc.body) {
          const field = root.querySelector("#ns-input");
          if (field && !field.disabled) {
            field.focus();
          } else if (title) {
            title.tabIndex = -1;
            title.focus();
          }
        }
      }
    }
    // D8: a group of checkboxes is named after its field title.
    for (const group of root.querySelectorAll(".ns-w-multi")) {
      const title = text(group.parentElement?.querySelector(".ns-w-label")).replace(/\s*\*$/, "");
      set(group, "role", "group");
      set(group, "aria-label", title || "Choices");
    }
    // D6: a log row with hidden detail takes the keyboard, and says whether it is open.
    for (const row of root.querySelectorAll("#ns-rows .ns-row")) {
      const detail = row.querySelector("pre");
      if (!detail) {
        continue;
      }
      PageFixes.makeRowButton(row, detail);
    }
    // D3: the agent details panel is a named modal dialog.
    const panel = root.querySelector("#ns-modal") || doc.querySelector("#ns-modal");
    if (panel) {
      const heading = panel.querySelector("h4");
      if (heading) {
        heading.id ||= "ns-modal-title";
        set(panel, "role", "dialog");
        set(panel, "aria-modal", "true");
        set(panel, "aria-labelledby", heading.id);
      }
    }
  }

  /**
   * Move focus to a card's title the first time the card is seen, when focus is in the
   * chat (not a text field of the chat while it holds text, where the visitor is typing) or on the
   * page body, and not in the page's own form.
   *
   * :param card: The card.
   * :param title: Its title element.
   */
  static focusTitle(card, title) {
    if (card.dataset.focusDone) {
      return;
    }
    card.dataset.focusDone = "1";
    const active = document.activeElement;
    if (active && active !== document.body && (!active.closest("#agent-app") || (active.matches("textarea, input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=reset], [type=range], [type=color], [type=file], [type=image], [type=hidden])") && active.value))) {
      return;
    }
    // tabIndex -1 lets the title take focus. Enter cannot activate a title.
    title.tabIndex = -1;
    title.focus();
  }

  /**
   * Start a chat message with the writer's name as hidden text, so a screen reader says it
   * with the message. The runtime may replace the message text, so this runs each pass.
   *
   * :param message: The message element.
   * :param name: "You" or "Assistant".
   */
  static speaker(message, name) {
    const first = message.firstElementChild;
    if (first?.classList.contains("od-speaker")) {
      return;
    }
    const tag = document.createElement("span");
    tag.className = "od-speaker";
    tag.textContent = `${name}: `;
    message.prepend(tag);
  }

  /**
   * Make a log row a button for the keyboard: Tab reaches it, Enter or Space shows or
   * hides its detail through the click the runtime already handles.
   *
   * :param row: The log row.
   * :param detail: The row's hidden <pre>.
   */
  static makeRowButton(row, detail) {
    PageFixes.set(row, "role", "button");
    PageFixes.set(row, "tabindex", "0");
    PageFixes.set(row, "aria-expanded", detail.style.display !== "none");
    if (!row.dataset.keys) {
      row.dataset.keys = "1";
      row.addEventListener("keydown", (event) => {
        if (event.target === row && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          row.click();
        }
      });
    }
  }

  /**
   * Keep Tab inside the open agent details panel. Escape and the close button already
   * work in the runtime, and the runtime returns focus to the card that opened it.
   *
   * :param event: A keydown event.
   */
  static trapTab(event) {
    const panel = document.querySelector("#ns-modal:not([hidden])");
    if (event.key !== "Tab" || !panel) {
      return;
    }
    const stops = [...panel.querySelectorAll("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")];
    if (!stops.length) {
      return;
    }
    const first = stops[0];
    const last = stops[stops.length - 1];
    const inside = panel.contains(document.activeElement);
    if (!inside || (event.shiftKey && document.activeElement === first)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /**
   * Repair the mount now and each time the runtime changes it.
   *
   * :param root: The assistant mount, #agent-app.
   * :return: The observer.
   */
  static install(root) {
    let queued = false;
    const run = () => {
      queued = false;
      PageFixes.apply(root);
    };
    const observer = new MutationObserver(() => {
      if (!queued) {
        queued = true;
        queueMicrotask(run);
      }
    });
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style", "hidden"],
    });
    document.addEventListener("keydown", PageFixes.trapTab);
    PageFixes.apply(root);
    return observer;
  }
}
