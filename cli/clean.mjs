// No control character and no format character (bidi marks, zero-width joiners) reaches the terminal,
// except the line break and the tab.
export const clean = (text) => String(text).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]|\p{Cf}/gu, "");

// JSON.stringify escapes U+0000 to U+001F; DEL, the C1 range (U+007F to U+009F) and the format
// characters are escaped here, one \u escape per UTF-16 unit.
// Outside a string no such character can occur, so the result is still the same JSON.
export const toJson = (value) => JSON.stringify(value, null, 2).replace(/[\u007f-\u009f]|\p{Cf}/gu, (char) => char.split("").map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`).join(""));
