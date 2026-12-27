export const STATUS = {
  all: "Alle Laufzeiten",
  expired: "Abgelaufen",
  week: "Läuft in 7 Tagen ab",
  month: "Läuft in 30 Tagen ab",
  active: "Nicht abgelaufen",
  ended: "Beendet",
};

export const SORT = {
  expires: "Ablaufdatum",
  name: "Name",
  priceDown: "Preis, höchster zuerst",
  priceUp: "Preis, niedrigster zuerst",
};

export const GROUP = {
  term: "Restlaufzeit",
  month: "Monat",
  none: "Keine Gruppen",
};

export const DEFAULT_FILTER = { text: "", open: false, plan: "", status: "all", within: null, sort: "expires", group: "term" };

const TERMS = [
  ["Abgelaufen", (left) => left < 0],
  ["In den nächsten 7 Tagen", (left) => left >= 0 && left <= 7],
  ["In den nächsten 30 Tagen", (left) => left > 7 && left <= 30],
  ["Später", (left) => left > 30],
];

export const toneOf = (left) => (left <= 30 ? "red" : left <= 60 ? "amber" : "");

export const scaleOf = (items) => Math.max(60, ...items.filter((i) => !i.ended).map((i) => i.left));

const monthTitle = (month) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString("de-DE", { month: "long", year: "numeric", timeZone: "UTC" });

export function groupSubscriptions(items, group) {
  if (!items.length) return [];
  if (group === "none") return [{ title: "", items }];
  if (group === "month") {
    const months = new Map();
    for (const item of items) {
      const month = item.expires.slice(0, 7);
      months.set(month, [...(months.get(month) ?? []), item]);
    }
    return [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, list]) => ({ title: monthTitle(month), items: list }));
  }
  return TERMS.map(([title, test]) => ({ title, items: items.filter((i) => test(i.left)) })).filter((g) => g.items.length);
}

const contains = (query, values) => {
  const haystack = values.join(" ").toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => haystack.includes(word));
};

const statusTests = {
  all: () => true,
  expired: (i) => !i.ended && i.left < 0,
  week: (i) => !i.ended && i.left >= 0 && i.left <= 7,
  month: (i) => !i.ended && i.left >= 0 && i.left <= 30,
  active: (i) => !i.ended && i.left >= 0,
  ended: (i) => Boolean(i.ended),
};

const expiresWithin = (i, days) => !i.ended && i.left >= 0 && i.left <= days;

const byName = (a, b) => a.name.localeCompare(b.name, "de") || a.left - b.left;
const comparators = {
  expires: (a, b) => a.left - b.left || a.name.localeCompare(b.name, "de"),
  name: byName,
  priceDown: (a, b) => b.price - a.price || byName(a, b),
  priceUp: (a, b) => a.price - b.price || byName(a, b),
};

export const isFiltered = (f) => Boolean(f.text.trim() || f.open || f.plan || f.status !== "all" || f.within !== null);

export function filterSubscriptions(items, f) {
  return items
    .filter(
      (i) =>
        contains(f.text.trim(), [i.name, i.username, i.email, i.phone, i.plan, i.tags, i.note, i.manager]) &&
        (!f.open || i.open) &&
        (!f.plan || i.planId === Number(f.plan)) &&
        statusTests[f.status](i) &&
        (f.within === null || expiresWithin(i, f.within))
    )
    .sort(comparators[f.sort]);
}

export function filterCustomers(items, { text, idle }) {
  return items.filter((i) => contains(text.trim(), [i.name, i.email, i.phone, i.note, ...i.usernames]) && (!idle || !i.active));
}

export function restoreFilter(saved, planIds) {
  const f = { ...DEFAULT_FILTER, ...(saved && typeof saved === "object" ? saved : {}), text: "" };
  return {
    text: "",
    open: f.open === true,
    plan: planIds.includes(Number(f.plan)) ? String(f.plan) : "",
    status: Object.hasOwn(STATUS, f.status) ? f.status : "all",
    within: null,
    sort: Object.hasOwn(SORT, f.sort) ? f.sort : "expires",
    group: Object.hasOwn(GROUP, f.group) ? f.group : "term",
  };
}
