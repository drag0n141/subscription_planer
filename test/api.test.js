import assert from "node:assert/strict";
import { test } from "node:test";
import { serve } from "./helpers.js";

const now = () => new Date(2026, 11, 23, 10, 0);

async function setup(t) {
  const s = await serve({}, { now });
  t.after(s.close);
  const plan = (await s.call("POST", "/plans", { name: "Jahresabo", priceCents: 6000, months: 12 })).data.id;
  const create = (extra = {}) =>
    s.call("POST", "/subscriptions", {
      customer: { name: "Erika Muster" }, username: "erika",
      planId: plan, priceCents: 6000, months: 12, startsOn: "2026-01-10", expiresOn: "2027-01-10", ...extra,
    });
  const state = async () => (await s.call("GET", "/state")).data;
  return { ...s, plan, create, state };
}

test("renew and undo keep expiry and payments consistent", async (t) => {
  const { call, create, state } = await setup(t);
  const { id } = (await create({ paid: true })).data;
  const renewed = await call("POST", `/subscriptions/${id}/renew`, { expectedExpiry: "2027-01-10", paid: false });
  assert.equal(renewed.data.expiresOn, "2028-01-10");
  assert.equal((await call("POST", `/subscriptions/${id}/renew`, { expectedExpiry: "2027-01-10" })).status, 409);
  let s = await state();
  assert.deepEqual(s.periods.map((p) => [p.to_on, p.paid, p.paid_on]), [["2028-01-10", 0, null], ["2027-01-10", 1, "2026-12-23"]]);
  await call("PUT", `/periods/${s.periods[0].id}/payment`, { paid: true, paidOn: "2026-12-20" });
  assert.equal((await state()).periods[0].paid_on, "2026-12-20");
  await call("POST", `/subscriptions/${id}/undo-renewal`);
  s = await state();
  assert.equal(s.subscriptions[0].expires_on, "2027-01-10");
  assert.equal(s.periods.length, 1);
  assert.equal((await call("POST", `/subscriptions/${id}/undo-renewal`)).status, 409);
});

test("one customer can have several subscriptions and deleting removes them", async (t) => {
  const { call, create, state } = await setup(t);
  await create();
  const customerId = (await state()).customers[0].id;
  assert.equal((await create({ customerId, username: "erika2" })).status, 201);
  let s = await state();
  assert.deepEqual(s.subscriptions.map((x) => x.username), ["erika", "erika2"]);
  assert.equal(s.customers.length, 1);
  assert.equal(s.subscriptions.length, 2);
  await call("DELETE", `/customers/${customerId}`);
  s = await state();
  assert.equal(s.subscriptions.length + s.periods.length, 0);
});

test("invalid input is rejected and leaves nothing behind", async (t) => {
  const { call, create, plan, state } = await setup(t);
  assert.equal((await create({ expiresOn: "2027-02-30" })).status, 400);
  assert.equal((await create({ expiresOn: "2025-01-01" })).status, 400);
  assert.equal((await create({ customer: { name: " " }, username: "" })).status, 400);
  assert.equal((await create({ priceCents: -1 })).status, 400);
  assert.equal((await call("POST", "/plans", { name: "jahresabo", priceCents: 1, months: 1 })).status, 400);
  assert.equal((await state()).customers.length, 0);
  await create();
  assert.equal((await call("DELETE", `/plans/${plan}`)).status, 409);
});

test("import groups customers, skips duplicates and is atomic", async (t) => {
  const { call, state } = await setup(t);
  const row = { name: "Max Beispiel", username: "max", email: "m@example.com", phone: "", plan: "Jahresabo", priceCents: 5000, months: 12, expiresOn: "2027-05-01" };
  const rows = [row, { ...row, username: "max2" }, { ...row, plan: "Zusatz" }];
  assert.deepEqual((await call("POST", "/import", { rows, paid: true })).data, { added: 3, skipped: 0, updated: 0 });
  assert.deepEqual((await call("POST", "/import", { rows, paid: true })).data, { added: 0, skipped: 3, updated: 0 });
  const failed = await call("POST", "/import", { rows: [{ ...row, name: "Neu" }, { ...row, expiresOn: "x" }] });
  assert.equal(failed.status, 400);
  assert.match(failed.data.error, /^Eintrag 2/);
  const s = await state();
  assert.equal(s.customers.length, 1);
  assert.equal(s.plans.length, 2);
  assert.ok(s.periods.every((p) => p.paid === 1 && p.paid_on === null));
});

test("changes need the client header", async (t) => {
  const { base } = await setup(t);
  const res = await fetch(`${base}/api/plans`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(res.status, 403);
});

test("each subscription carries a WhatsApp message from the template", async (t) => {
  const { call, create, state } = await setup(t);
  await create({ expiresOn: "2026-12-30" });
  await create({ customer: { name: "Max" }, username: "", expiresOn: "2026-12-20" });
  const texts = (await state()).subscriptions.map((s) => s.whatsapp_text.replace(/\u00a0/g, " "));
  assert.deepEqual(texts, [
    "Hallo Max, dein Jahresabo ist seit 3 Tagen abgelaufen. Ablaufdatum: 20.12.2026. Möchtest du für 60,00 € verlängern?",
    "Hallo Erika, dein Jahresabo (erika) läuft in 7 Tagen ab. Ablaufdatum: 30.12.2026. Möchtest du für 60,00 € verlängern?",
  ]);
  const { settings } = await state();
  await call("PUT", "/settings", { ...settings, whatsapp: "" });
  assert.equal((await state()).subscriptions[0].whatsapp_text, "");
});

test("tags of the subscription type can be used in the texts", async (t) => {
  const { call, create, plan, state } = await setup(t);
  await create();
  const { settings } = await state();
  await call("PUT", "/settings", { ...settings, whatsapp: "{abo} ({tags}) {wann}" });
  const edit = (tags) => call("PUT", `/plans/${plan}`, { name: "Jahresabo", priceCents: 6000, months: 12, tags });
  const message = async () => (await state()).subscriptions[0].whatsapp_text;
  assert.equal(await message(), "Jahresabo läuft in 18 Tagen ab");
  assert.equal((await edit(" 4K,Familie, ,4k ")).status, 200);
  assert.equal((await state()).plans[0].tags, "4K, Familie");
  assert.equal(await message(), "Jahresabo (4K, Familie) läuft in 18 Tagen ab");
  assert.equal((await edit("x".repeat(201))).status, 400);
  await call("POST", "/plans", { name: "Neu", priceCents: 1, months: 1, tags: "HD" });
  assert.equal((await state()).plans.find((p) => p.name === "Neu").tags, "HD");
});

test("notes are imported and added to subscriptions imported without them", async (t) => {
  const { call, state } = await setup(t);
  const row = { name: "Max", username: "max", email: "", phone: "", plan: "Jahresabo", priceCents: 5000, months: 12, expiresOn: "2027-05-01" };
  await call("POST", "/import", { rows: [row] });
  assert.deepEqual((await call("POST", "/import", { rows: [{ ...row, note: "2 Geräte" }] })).data, { added: 0, skipped: 0, updated: 1 });
  assert.deepEqual((await call("POST", "/import", { rows: [{ ...row, note: "anders" }] })).data, { added: 0, skipped: 1, updated: 0 });
  const s = await state();
  assert.deepEqual(s.subscriptions.map((x) => x.note), ["2 Geräte"]);
  assert.equal(s.customers[0].note, "");
});

test("a renewal stores the given payment date", async (t) => {
  const { call, create, state } = await setup(t);
  const { id } = (await create()).data;
  const renew = (body) => call("POST", `/subscriptions/${id}/renew`, body);
  assert.equal((await renew({ expectedExpiry: "2027-01-10", paid: true, paidOn: "" })).status, 400);
  await renew({ expectedExpiry: "2027-01-10", paid: true, paidOn: "2026-12-05" });
  await renew({ expectedExpiry: "2028-01-10", paid: true });
  await renew({ expectedExpiry: "2029-01-10", paid: false, paidOn: "" });
  assert.deepEqual((await state()).periods.slice(0, 3).map((p) => p.paid_on), [null, "2026-12-23", "2026-12-05"]);
});

test("customers without a name are identified by their username", async (t) => {
  const { call, create, state } = await setup(t);
  assert.equal((await create({ customer: {}, username: "kranti_6" })).status, 201);
  const row = { name: "", email: "", phone: "", plan: "Jahresabo", priceCents: 5000, months: 12 };
  const rows = [
    { ...row, username: "kranti_6", expiresOn: "2027-05-01" },
    { ...row, username: "andere", expiresOn: "2027-05-01" },
    { ...row, username: "", email: "nur@example.com", expiresOn: "2027-05-01" },
  ];
  assert.deepEqual((await call("POST", "/import", { rows })).data, { added: 3, skipped: 0, updated: 0 });
  assert.deepEqual((await call("POST", "/import", { rows })).data, { added: 0, skipped: 3, updated: 0 });
  assert.equal((await call("POST", "/import", { rows: [{ ...row, username: "", expiresOn: "2027-05-01" }] })).status, 400);
  const s = await state();
  assert.equal(s.customers.length, 3);
  const { id } = s.customers.find((c) => s.subscriptions.filter((x) => x.customer_id === c.id).length === 2);
  assert.equal((await call("PUT", `/customers/${id}`, { name: "" })).status, 200);
  assert.equal((await call("POST", "/customers", { name: "" })).status, 400);
  assert.match(s.subscriptions.find((x) => x.username === "andere").whatsapp_text, /^Hallo, dein Jahresabo \(andere\) läuft/);
});

test("customers can be referred by and manage subscriptions for other customers", async (t) => {
  const { call, create, state } = await setup(t);
  const max = (await call("POST", "/customers", { name: "Max" })).data.id;
  const { id } = (await create({ customer: { name: "Erika", referredById: max }, managedById: max })).data;
  let s = await state();
  const erika = s.customers.find((c) => c.name === "Erika");
  assert.equal(erika.referred_by_id, max);
  assert.equal(s.subscriptions[0].managed_by_id, max);

  assert.equal((await call("PUT", `/customers/${max}`, { name: "Max", referredById: max })).status, 400);
  assert.equal((await call("PUT", `/customers/${max}`, { name: "Max", referredById: erika.id })).status, 400);
  assert.equal((await call("POST", "/customers", { name: "Neu", referredById: 99 })).status, 404);
  assert.equal((await create({ customerId: max, managedById: max })).status, 400);
  const edit = (managedById) =>
    call("PUT", `/subscriptions/${id}`, { planId: s.plans[0].id, priceCents: 6000, months: 12, expiresOn: "2027-01-10", managedById });
  assert.equal((await edit(erika.id)).status, 400);
  assert.equal((await edit(null)).status, 200);
  assert.equal((await state()).subscriptions[0].managed_by_id, null);
  await edit(max);

  await call("DELETE", `/customers/${max}`);
  s = await state();
  assert.deepEqual(s.customers.map((c) => [c.name, c.referred_by_id]), [["Erika", null]]);
  assert.deepEqual(s.subscriptions.map((x) => x.managed_by_id), [null]);
});
