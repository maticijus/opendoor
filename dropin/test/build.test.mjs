// The drop-in file is generated. It must match a fresh build and load as a classic script.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { OUTPUT, buildDropin } from "../../scripts/build-dropin.mjs";

test("dropin/opendoor-dropin.js matches a fresh build", () => {
  assert.equal(readFileSync(OUTPUT, "utf8"), buildDropin(), "run: node scripts/build-dropin.mjs");
});

test("the built file is a classic script with no import or export", () => {
  const text = readFileSync(OUTPUT, "utf8");
  assert.doesNotMatch(text, /^\s*(import|export)\b/m);
  assert.doesNotThrow(() => new vm.Script(text));
});
