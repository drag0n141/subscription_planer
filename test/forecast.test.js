import assert from "node:assert/strict";
import { test } from "node:test";
import { addMonths as serverAddMonths } from "../src/dates.js";
import { addMonths, forecast } from "../public/forecast.js";

const sub = (expires_on, months, price_cents, ended = 0) => ({ expires_on, months, price_cents, ended });
const filled = (list, periods = []) => forecast(list, periods, "2026-12-23").filter((m) => m.count).map((m) => [m.month, m.cents, m.count]);

test("the forecast covers twelve calendar months", () => {
  const months = forecast([], [], "2026-12-23");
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

test("a renewed subscription stays in the month in which it was due", () => {
  const first = { id: 1, subscription_id: 7, from_on: "2025-12-28", to_on: "2026-12-28", amount_cents: 6000, paid: 1, paid_on: "2025-12-28" };
  const renewed = (from_on, expires_on, more = {}, ended = 0) =>
    filled([{ id: 7, ...sub(expires_on, 12, 6000, ended) }], [{ ...first, id: 2, from_on, to_on: expires_on, amount_cents: 5000, paid: 0, paid_on: null, ...more }, first]);
  const paid = (paid_on) => ({ paid: 1, paid_on });

  assert.deepEqual(filled([{ id: 7, ...sub("2026-12-28", 12, 6000) }], [first]), [["2026-12", 6000, 1]]);
  assert.deepEqual(renewed("2026-12-28", "2027-12-28", paid("2026-12-23")), [["2026-12", 5000, 1]]);
  assert.deepEqual(renewed("2026-12-28", "2027-12-28"), [["2026-12", 5000, 1]]);
  assert.deepEqual(renewed("2027-01-10", "2028-01-10", paid("2026-12-23")), [["2027-01", 5000, 1]]);
  assert.deepEqual(renewed("2027-12-28", "2028-12-28"), []);
  assert.deepEqual(renewed("2026-12-28", "2027-12-28", {}, 1), []);

  // Overdue since November: current month while open or paid in it, otherwise the revenue of an earlier month.
  assert.deepEqual(renewed("2026-11-20", "2027-12-20"), [["2026-12", 5000, 1]]);
  assert.deepEqual(renewed("2026-11-20", "2027-12-20", paid("2026-12-05")), [["2026-12", 5000, 1]]);
  assert.deepEqual(renewed("2026-11-20", "2027-12-20", paid("2026-11-30")), []);
});

test("browser and server calculate the same dates", () => {
  for (const [date, n] of [["2027-01-31", 1], ["2028-02-29", 12], ["2026-12-23", 12], ["2026-11-15", 1], ["2026-10-31", 4]]) {
    assert.equal(addMonths(date, n), serverAddMonths(date, n));
  }
});
