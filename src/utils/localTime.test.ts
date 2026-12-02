import assert from "node:assert/strict";
import test from "node:test";
import { formatDateLocalized, formatTimestampLocalized } from "./localTime.ts";

// The server mirrors these outputs in ccrm_format_date() (public/api/notifications_lib.php) and the
// public ticket widget; scripts/test/format-date-parity.php checks the PHP side against these values.
test("formatDateLocalized gives each UI language its regional format", () => {
  assert.equal(formatDateLocalized("2026-12-03", "sk"), "3. 12. 2026");
  assert.equal(formatDateLocalized("2026-12-03", "hu"), "2026. 12. 03.");
  assert.equal(formatDateLocalized("2026-12-03", "en"), "03/12/2026");
});

test("formatDateLocalized leaves what is not a date alone", () => {
  assert.equal(formatDateLocalized("", "sk"), "");
  assert.equal(formatDateLocalized(null, "sk"), "");
  assert.equal(formatDateLocalized("soon", "sk"), "soon");
});

test("formatTimestampLocalized localizes the date and keeps HH:MM", () => {
  assert.equal(formatTimestampLocalized("2026-12-03 09:30", "sk"), "3. 12. 2026 09:30");
  assert.equal(formatTimestampLocalized("2026-12-03T09:30:45", "hu"), "2026. 12. 03. 09:30");
  assert.equal(formatTimestampLocalized("2026-12-03 09:30:45", "en"), "03/12/2026 09:30");
  assert.equal(formatTimestampLocalized("2026-12-03", "sk"), "3. 12. 2026");
});
