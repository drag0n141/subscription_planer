import assert from "node:assert/strict";
import { test } from "node:test";
import { addMonths as serverAddMonths } from "../src/dates.js";
import { addMonths, forecast } from "../public/forecast.js";

const sub = (expires_on, months, price_cents, ended = 0) => ({ expires_on, months, price_cents, ended });
const filled = (list) => forecast(list, "2026-12-23").filter((m) => m.count).map((m) => [m.month, m.cents, m.count]);

test("the forecast covers twelve calendar months", () => {
  const months = forecast([], "2026-12-23");
  assert.equal(months.length, 12);
  assert.equal(months[0].month, "2026-12");
  assert.equal(months[11].month, "2027-11");
});

test("yearly subscriptions count once, shorter terms repeatedly", () => {
  assert.deepEqual(filled([sub("2026-12-25", 12, 6000), sub("2027-01-10", 12, 5000)]), [["2026-12", 6000, 1], ["2027-01", 5000, 1]]);
  assert.deepEqual(filled([sub("2027-01-31", 3, 1000)]), [["2027-01", 1000, 1], ["2027-04", 1000, 1], ["2027-07", 1000, 1], ["2027-10", 1000, 1]]);
  assert.equal(filled([sub("2026-12-31", 1, 550)]).length, 12);
});

test("expired subscriptions count in the current month, ended ones never", () => {
  assert.deepEqual(filled([sub("2025-03-01", 12, 6000), sub("2027-02-01", 12, 6000, 1)]), [["2026-12", 6000, 1]]);
  assert.deepEqual(filled([sub("2028-02-01", 12, 6000)]), []);
});

test("browser and server calculate the same dates", () => {
  for (const [date, n] of [["2027-01-31", 1], ["2028-02-29", 12], ["2026-12-23", 12], ["2026-11-15", 1], ["2026-10-31", 4]]) {
    assert.equal(addMonths(date, n), serverAddMonths(date, n));
  }
});
