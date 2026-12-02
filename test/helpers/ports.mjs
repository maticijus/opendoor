// The first loopback port of a test run. Set OPENDOOR_TEST_PORT to run two copies of the
// tests at the same time. Each test helper takes a fixed offset from it (0 to 40 in all):
//   0 to 2    test/helpers/drive.mjs
//   3 and 4   scripts/gate.mjs
//   5 and 6   dropin/test/harness.mjs
//   7 to 15   e2e/site/harness.mjs
//   16 to 25  e2e/spec6/harness.mjs
//   26 to 34  test/cli.test.mjs
//   35 to 38  test/cli-pin.test.mjs
const base = Number(process.env.OPENDOOR_TEST_PORT || 8300);
if (!Number.isInteger(base) || base < 1024 || base > 65000) {
  throw new Error(`OPENDOOR_TEST_PORT must be a port number from 1024 to 65000, got ${process.env.OPENDOOR_TEST_PORT}.`);
}
export const BASE = base;
