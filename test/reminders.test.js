import assert from "node:assert/strict";
import { test } from "node:test";
import { serve } from "./helpers.js";

async function setup(t, settings = {}) {
  const clock = { now: new Date(2026, 11, 23, 8, 0) };
  const sent = [];
  const apprise = { status: 200 };
  const s = await serve(
    { APPRISE_URL: "http://apprise.test/notify/apprise" },
    {
      now: () => clock.now,
      fetchFn: async (url, init) => {
        sent.push({ url, ...JSON.parse(init.body) });
        return { ok: apprise.status < 400, status: apprise.status };
      },
    }
  );
  t.after(s.close);
  await s.call("PUT", "/settings", { ...s.db.getSettings(), ...settings });
  const plan = (await s.call("POST", "/plans", { name: "Jahresabo", priceCents: 6000, months: 12 })).data.id;
  const add = async (name, expiresOn, extra = {}) =>
    (await s.call("POST", "/subscriptions", { customer: { name }, planId: plan, priceCents: 6000, months: 12, startsOn: "2025-01-01", expiresOn, ...extra })).data.id;
  const at = async (day, hour) => {
    clock.now = new Date(2026, 11, day, hour, 0);
    await s.reminders.tick();
  };
  return { ...s, add, at, sent, apprise, clock };
}

test("sends once per configured point, not before the configured time", async (t) => {
  const { add, at, sent } = await setup(t);
  await add("Erika", "2026-12-30", { username: "erika1" });
  await at(23, 8);
  assert.equal(sent.length, 0);
  await at(23, 9);
  await at(23, 10);
  await at(24, 9);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].title, "Erika: Jahresabo läuft in 7 Tagen ab");
  assert.match(sent[0].body, /^Jahresabo von Erika \(erika1\) läuft in 7 Tagen ab\. Ablaufdatum: 30\.12\.2026, Preis: 60,00/);
  await at(29, 9);
  assert.equal(sent.length, 2);
  assert.match(sent[1].body, /morgen/);
});

test("reminders fill in the tags of the subscription type", async (t) => {
  const { add, at, sent, call } = await setup(t, { title: "{name} {tags}", body: "{abo}: {tags}" });
  await add("Erika", "2026-12-30");
  const { id } = (await call("GET", "/state")).data.plans[0];
  await call("PUT", `/plans/${id}`, { name: "Jahresabo", priceCents: 6000, months: 12, tags: "4K, Familie" });
  await at(23, 9);
  assert.deepEqual([sent[0].title, sent[0].body], ["Erika 4K, Familie", "Jahresabo: 4K, Familie"]);
});

test("retries after a failure without repeating successful messages", async (t) => {
  const { add, at, sent, apprise, clock, reminders } = await setup(t);
  await add("Erika", "2026-12-30");
  apprise.status = 424;
  await at(23, 9);
  await at(23, 9);
  assert.equal(sent.length, 1);
  apprise.status = 200;
  clock.now = new Date(2026, 11, 23, 9, 16);
  await reminders.tick();
  await at(23, 12);
  assert.equal(sent.length, 2);
});

test("respects own days, disabled reminders, ended and long expired subscriptions", async (t) => {
  const { add, at, sent, call } = await setup(t, { days: [7, -3] });
  await add("Eigene", "2027-02-01", { reminderDays: [60] });
  await add("Keine", "2026-12-24", { reminderDays: [] });
  await add("Uralt", "2026-03-01");
  await add("Gerade abgelaufen", "2026-12-20");
  const ended = await add("Beendet", "2026-12-24");
  const plan = (await call("GET", "/state")).data.plans[0].id;
  await call("PUT", `/subscriptions/${ended}`, { planId: plan, priceCents: 1, months: 1, expiresOn: "2026-12-24", ended: true });
  await at(23, 9);
  assert.deepEqual(sent.map((m) => m.title), ["Gerade abgelaufen: Jahresabo ist seit 3 Tagen abgelaufen", "Eigene: Jahresabo läuft in 40 Tagen ab"]);
});

test("digest, tag and direct targets", async (t) => {
  const { add, at, sent } = await setup(t, { mode: "digest", appriseTag: "abos", appriseTargets: "gotify://host/token" });
  await add("A", "2026-12-24");
  await add("B", "2026-12-25");
  await at(23, 9);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].title, "2 Abos laufen ab");
  assert.equal(sent[0].body.split("\n").length, 2);
  assert.equal(sent[0].tag, "abos");
  assert.equal(sent[0].urls, "gotify://host/token");
});

test("a renewed subscription is reminded again for the new date", async (t) => {
  const { add, sent, call, clock, reminders } = await setup(t);
  const id = await add("Erika", "2026-12-24");
  await call("POST", "/reminders/run");
  await call("POST", `/subscriptions/${id}/renew`, { expectedExpiry: "2026-12-24" });
  await call("POST", "/reminders/run");
  assert.equal(sent.length, 1);
  clock.now = new Date(2027, 11, 23, 9, 0);
  await reminders.tick();
  assert.equal(sent.length, 2);
});

test("an Apprise address without targets counts as an error", async (t) => {
  const { call, apprise } = await setup(t);
  apprise.status = 204;
  const res = await call("POST", "/reminders/test");
  assert.equal(res.status, 502);
  assert.match(res.data.error, /kein Ziel/);
});

test("messages use the username when there is no name", async (t) => {
  const { add, at, sent } = await setup(t);
  await add("", "2026-12-30", { username: "kranti_6" });
  await at(23, 9);
  assert.equal(sent[0].title, "kranti_6: Jahresabo läuft in 7 Tagen ab");
  assert.match(sent[0].body, /^Jahresabo von kranti_6 läuft in 7 Tagen ab\./);
});
