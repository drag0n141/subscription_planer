import assert from "node:assert/strict";
import { test } from "node:test";
import { guessMonths, parseCents, parseDate, parseList, toEntries } from "../public/import.js";

const defaults = { plan: "Standard", months: 12 };
const expected = {
  name: "Erika Muster",
  username: "erika",
  email: "erika@example.com",
  phone: "0151 2345678",
  plan: "Standard",
  priceCents: 1250,
  expiresOn: "2027-03-01",
  months: 12,
  note: "",
};
const variants = {
  "semicolon with header": "Name;Username;E-Mail;Telefon;Preis;Ablaufdatum\nErika Muster;erika;erika@example.com;0151 2345678;12,50 €;01.03.2027",
  "comma with decimal comma": "Erika Muster, erika, erika@example.com, 0151 2345678, 12,50, 01.03.2027",
  "comma with euro sign": "Erika Muster, erika, erika@example.com, 0151 2345678, 12,50€, 1.3.27",
  tab: "Erika Muster\terika\terika@example.com\t0151 2345678\t12.50\t2027-03-01",
  "markdown table": "| Name | Username | Mail | Telefon | Preis | Ablauf |\n|---|---|---|---|---|---|\n| Erika Muster | erika | erika@example.com | 0151 2345678 | 12,50 | 01.03.2027 |",
  dashes: "Erika Muster - erika - erika@example.com - 0151 2345678 - 12,50 € - 01.03.2027",
  blocks: "Name: Erika Muster\nUsername: erika\nE-Mail: erika@example.com\nTelefon: 0151 2345678\nPreis: 12,50 €\nAblaufdatum: 01.03.2027",
};

for (const [name, text] of Object.entries(variants)) {
  test(`list format: ${name}`, () => {
    const [{ entry, problems }] = toEntries(parseList(text), defaults);
    assert.deepEqual(problems, []);
    assert.deepEqual(entry, expected);
  });
}

test("blocks are separated by blank lines or repeated fields", () => {
  const { rows } = parseList("Name: A\nPreis: 5\n\nName: B\nPreis: 6\nName: C\nPreis: 7");
  assert.equal(rows.length, 3);
});

test("unreadable values are reported", () => {
  const [{ problems }] = toEntries(parseList("Name;Preis;Ablauf\nErika;gratis;31.02.2027"), defaults);
  assert.deepEqual(problems, ["Preis nicht lesbar", "Datum nicht lesbar"]);
});

test("prices and dates", () => {
  assert.equal(parseCents("1.234,50 €"), 123450);
  assert.equal(parseCents("10"), 1000);
  assert.equal(parseCents("10,-"), 1000);
  assert.equal(parseCents(""), null);
  assert.equal(parseDate("31.04.2027"), null);
});

test("terms come from existing types, then from the name, then from the default", () => {
  assert.equal(guessMonths("Monatsabo"), 1);
  assert.equal(guessMonths("Premium 6 Monate"), 6);
  assert.equal(guessMonths("Jahresabo"), 12);
  assert.equal(guessMonths("Premium"), null);
  const list = parseList("Name;Preis;Ablauf;Abo\nA;5;01.01.2027;Premium\nB;5;01.01.2027;Monatsabo\nC;5;01.01.2027;Basis");
  const entries = toEntries(list, { ...defaults, plans: [{ name: "premium", months: 24 }] });
  assert.deepEqual(entries.map((e) => e.entry.months), [24, 1, 12]);
});

const notes = {
  "extra column with header": ["Name;Preis;Ablauf;Gerät;Info\nA;5;01.01.2027;Fire TV;zahlt bar", "Gerät: Fire TV\nzahlt bar"],
  "purchase date is not the expiry": ["Name;Kaufdatum;Preis;Ablaufdatum\nA;01.01.2026;5;01.01.2027", "Kaufdatum: 01.01.2026"],
  "extra column without header": ["A, a1, a@example.com, 5, 01.01.2027, zwei Geräte\nB, b1, b@example.com, 5, 01.02.2027, ", "zwei Geräte"],
  "text below an entry": ["A; a1; 5 €; 01.01.2027\nzahlt immer spät\nüber Bernd\nB; b1; 5 €; 01.02.2027", "zahlt immer spät\nüber Bernd"],
  "blocks": ["Name: A\nPreis: 5\nAblauf: 01.01.2027\nGerät: Fire TV\nzahlt bar\n\nName: B\nPreis: 5\nAblauf: 01.02.2027", "Gerät: Fire TV\nzahlt bar"],
};
for (const [name, [text, note]] of Object.entries(notes)) {
  test(`notes: ${name}`, () => {
    const entries = toEntries(parseList(text), defaults);
    assert.deepEqual(entries[0].problems, []);
    assert.equal(entries[0].entry.expiresOn, "2027-01-01");
    assert.equal(entries[0].entry.note, note);
    if (entries[1]) assert.equal(entries[1].entry.note, "");
  });
}
