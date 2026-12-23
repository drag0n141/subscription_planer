import assert from "node:assert/strict";
import { test } from "node:test";
import { addMonths, daysBetween, isDate } from "../src/dates.js";

test("addMonths clamps to the end of the month", () => {
  assert.equal(addMonths("2027-01-31", 1), "2027-02-28");
  assert.equal(addMonths("2028-02-29", 12), "2029-02-28");
  assert.equal(addMonths("2026-12-23", 12), "2027-12-23");
  assert.equal(addMonths("2026-11-15", 1), "2026-12-15");
});

test("daysBetween ignores daylight saving changes", () => {
  assert.equal(daysBetween("2027-03-27", "2027-03-29"), 2);
  assert.equal(daysBetween("2027-01-02", "2026-12-31"), -2);
});

test("isDate rejects impossible dates", () => {
  assert.equal(isDate("2027-02-29"), false);
  assert.equal(isDate("2028-02-29"), true);
  assert.equal(isDate("29.02.2028"), false);
});
