import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_FILTER, activeFilters, filterCustomers, filterSubscriptions, groupSubscriptions, isFiltered, restoreFilter, scaleOf, tagsOf, toneOf } from "../public/filters.js";

const base = { username: "", email: "", phone: "", plan: "Jahresabo", planId: 1, open: false, ended: 0 };
const items = [
  { ...base, name: "Zoe", left: 5, price: 6000, username: "zoe1" },
  { ...base, name: "Änne", left: -2, price: 500, plan: "Premium", planId: 2, tags: "4K, Familie" },
  { ...base, name: "Max", left: 20, price: 9000, open: true },
  { ...base, name: "Ida", left: 90, price: 6000, manager: "Petra" },
  { ...base, name: "Ole", left: -50, price: 100, ended: 1 },
];
const names = (f) => filterSubscriptions(items, { ...DEFAULT_FILTER, ...f }).map((i) => i.name);

test("status, type, payment and text filters", () => {
  assert.deepEqual(names({ status: "expired" }), ["Änne"]);
  assert.deepEqual(names({ status: "week" }), ["Zoe"]);
  assert.deepEqual(names({ status: "month" }), ["Zoe", "Max"]);
  assert.deepEqual(names({ status: "active" }), ["Zoe", "Max", "Ida"]);
  assert.deepEqual(names({ status: "ended" }), ["Ole"]);
  assert.deepEqual(names({ plan: "2" }), ["Änne"]);
  assert.deepEqual(names({ open: true }), ["Max"]);
  assert.deepEqual(names({ text: " jahresabo ZOE1 " }), ["Zoe"]);
  assert.deepEqual(names({ text: "petra" }), ["Ida"]);
  assert.deepEqual(names({ text: "familie" }), ["Änne"]);
  assert.equal(isFiltered(DEFAULT_FILTER), false);
});

test("expiry within a number of days leaves out expired and ended subscriptions", () => {
  assert.deepEqual(names({ within: 0 }), []);
  assert.deepEqual(names({ within: 5 }), ["Zoe"]);
  assert.deepEqual(names({ within: 60 }), ["Zoe", "Max"]);
  assert.equal(isFiltered({ ...DEFAULT_FILTER, within: 0 }), true);
  assert.equal(restoreFilter({ within: 30 }, []).within, null);
});

test("tags are collected once and filter by the whole tag", () => {
  assert.deepEqual(tagsOf([{ tags: "HD, familie" }, { tags: "4K, Familie" }, { tags: "" }]), ["4K", "familie", "HD"]);
  assert.deepEqual(names({ tag: "familie" }), ["Änne"]);
  assert.deepEqual(names({ tag: "Fam" }), []);
  assert.deepEqual(names({ tag: "4K", plan: "1" }), []);
});

test("every active filter is listed with the change that clears it", () => {
  const f = { ...DEFAULT_FILTER, status: "week", within: 0, plan: "2", tag: "4K", open: true };
  const active = activeFilters(f, [{ id: 2, name: "Premium" }]);
  assert.deepEqual(active.map((a) => a.label), ["Läuft in 7 Tagen ab", "Läuft heute ab", "Premium", "Tag: 4K", "Offene Zahlungen"]);
  assert.deepEqual(Object.assign({}, f, ...active.map((a) => a.reset)), DEFAULT_FILTER);
});

test("sorting", () => {
  assert.deepEqual(names({}), ["Ole", "Änne", "Zoe", "Max", "Ida"]);
  assert.deepEqual(names({ sort: "name" }), ["Änne", "Ida", "Max", "Ole", "Zoe"]);
  assert.deepEqual(names({ sort: "priceDown" }), ["Max", "Ida", "Zoe", "Änne", "Ole"]);
  assert.deepEqual(names({ sort: "priceUp" }), ["Ole", "Änne", "Ida", "Zoe", "Max"]);
});

test("customers are found by username and by missing active subscriptions", () => {
  const customers = [
    { name: "Zoe", email: "", phone: "", note: "", usernames: ["zoe1"], active: 1 },
    { name: "Ole", email: "", phone: "", note: "", usernames: [], active: 0 },
  ];
  const find = (f) => filterCustomers(customers, { text: "", idle: false, ...f }).map((c) => c.name);
  assert.deepEqual(find({ text: "zoe1" }), ["Zoe"]);
  assert.deepEqual(find({ idle: true }), ["Ole"]);
  assert.deepEqual(find({}), ["Zoe", "Ole"]);
});

test("saved filters are checked before use", () => {
  assert.deepEqual(restoreFilter({ plan: "9", status: "constructor", sort: "x", group: "toString", text: "alt", tag: "weg" }, [{ id: 1, tags: "4K" }]), DEFAULT_FILTER);
  assert.deepEqual(restoreFilter({ plan: "1", status: "week", sort: "name", open: true, tag: "4k" }, [{ id: 1, tags: "4K" }]), { text: "", plan: "1", tag: "4K", status: "week", within: null, sort: "name", group: "term", open: true });
  assert.deepEqual(restoreFilter(null, []), DEFAULT_FILTER);
});

test("grouping by month is chronological and keeps the order inside a month", () => {
  const list = [
    { name: "B", expires: "2027-03-20", left: 85 },
    { name: "A", expires: "2027-03-01", left: 66 },
    { name: "C", expires: "2026-09-18", left: -98 },
    { name: "D", expires: "2028-03-01", left: 432 },
  ];
  const shape = (group) => groupSubscriptions(list, group).map((g) => [g.title, g.items.map((i) => i.name).join("")]);
  assert.deepEqual(shape("month"), [["September 2026", "C"], ["März 2027", "BA"], ["März 2028", "D"]]);
  assert.deepEqual(shape("term"), [["Abgelaufen", "C"], ["Später", "BAD"]]);
  assert.deepEqual(shape("none"), [["", "BACD"]]);
  assert.deepEqual(groupSubscriptions([], "none"), []);
});

test("remaining time is red up to 30 days, amber up to 60 days", () => {
  assert.deepEqual([-1, 0, 30, 31, 60, 61].map(toneOf), ["red", "red", "red", "amber", "amber", ""]);
});

test("the bar scale follows the longest running active subscription", () => {
  assert.equal(scaleOf(items), 90);
  assert.equal(scaleOf([{ left: 250 }, { left: 700, ended: 1 }]), 250);
  assert.equal(scaleOf([{ left: 5 }]), 60);
});
