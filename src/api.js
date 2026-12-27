import express from "express";
import { addMonths, isDate, localDate } from "./dates.js";
import { DETAILS, renderText } from "./reminders.js";

class Invalid extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const text = (v, label, { max = 200, required = false } = {}) => {
  const s = typeof v === "string" ? v.trim() : "";
  if (required && !s) throw new Invalid(`${label} fehlt.`);
  if (s.length > max) throw new Invalid(`${label} ist zu lang (höchstens ${max} Zeichen).`);
  return s;
};
const int = (v, label, min, max) => {
  if (!Number.isInteger(v) || v < min || v > max) throw new Invalid(`${label} ist ungültig.`);
  return v;
};
const cents = (v) => int(v, "Preis", 0, 100_000_000);
const term = (v) => int(v, "Laufzeit", 1, 120);
const date = (v, label) => {
  if (!isDate(v)) throw new Invalid(`${label} ist kein gültiges Datum.`);
  return v;
};
const tagList = (v) => {
  const tags = new Map();
  for (const tag of text(v, "Tags").split(",").map((t) => t.trim()).filter(Boolean)) {
    if (!tags.has(tag.toLowerCase())) tags.set(tag.toLowerCase(), tag);
  }
  return [...tags.values()].join(", ");
};
const reminderDays = (v) => {
  if (!Array.isArray(v) || v.length > 20) throw new Invalid("Erinnerungstage sind ungültig.");
  return [...new Set(v.map((d) => int(d, "Erinnerungstag", -365, 365)))].sort((a, b) => b - a);
};
const customerInput = (b) => ({
  name: text(b?.name, "Name"),
  email: text(b?.email, "E-Mail"),
  phone: text(b?.phone, "Telefon"),
  note: text(b?.note, "Notiz", { max: 2000 }),
});

const identified = (customer, username = "") => {
  if (!customer.name && !username && !customer.email && !customer.phone) throw new Invalid("Trage einen Namen oder einen Username ein.");
  return customer;
};

export function createApi(db, reminders, config, now = () => new Date()) {
  const api = express.Router();
  api.use(express.json({ limit: "2mb" }));

  const today = () => localDate(now());
  const find = (table, id, label) => {
    const row = db.get(`SELECT * FROM ${table} WHERE id = ?`, Number(id));
    if (!row) throw new Invalid(`${label} nicht gefunden.`, 404);
    return row;
  };
  const lastPeriod = (id) => db.get("SELECT * FROM periods WHERE subscription_id = ? ORDER BY id DESC LIMIT 1", id);

  const referrer = (value, customerId) => {
    if (value == null) return null;
    const { id } = find("customers", value, "Werbender Kunde");
    for (let next = id; next; next = db.get("SELECT referred_by_id FROM customers WHERE id = ?", next).referred_by_id) {
      if (next === customerId) throw new Invalid("Ein Kunde kann nicht von sich selbst oder von jemandem geworben sein, den er geworben hat.");
    }
    return id;
  };
  const manager = (value, customerId) => {
    if (value == null) return null;
    const { id } = find("customers", value, "Verwaltender Kunde");
    if (id === customerId) throw new Invalid("Als Verwalter kommt nur ein anderer Kunde infrage.");
    return id;
  };

  const addCustomer = (c) =>
    Number(
      db.run(
        "INSERT INTO customers (name, email, phone, note, referred_by_id) VALUES (?, ?, ?, ?, ?)",
        c.name, c.email, c.phone, c.note, c.referredBy ?? null
      ).lastInsertRowid
    );
  const addPeriod = (subscriptionId, { from, to, amount, paid, paidOn }) =>
    db.run(
      "INSERT INTO periods (subscription_id, from_on, to_on, amount_cents, paid, paid_on) VALUES (?, ?, ?, ?, ?, ?)",
      subscriptionId, from, to, amount, paid ? 1 : 0, paid ? paidOn : null
    );
  const addSubscription = (s) =>
    Number(
      db.run(
        `INSERT INTO subscriptions (customer_id, plan_id, username, price_cents, months, expires_on, note, reminder_days, managed_by_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        s.customerId, s.planId, s.username, s.price, s.months, s.expires, s.note, s.days, s.managedBy ?? null
      ).lastInsertRowid
    );
  const daysOrNull = (v) => (v == null ? null : JSON.stringify(reminderDays(v)));

  api.get("/state", (req, res) => {
    const settings = db.getSettings();
    const day = today();
    res.set("Cache-Control", "no-store").json({
      user: req.user,
      authDisabled: config.authDisabled,
      today: day,
      customers: db.all("SELECT * FROM customers ORDER BY name COLLATE NOCASE"),
      plans: db.all("SELECT * FROM plans ORDER BY name COLLATE NOCASE"),
      subscriptions: db
        .all(`${DETAILS} ORDER BY s.expires_on, s.id`)
        .map(({ name, email, phone, plan, tags, ...s }) => ({
          ...s,
          reminder_days: s.reminder_days ? JSON.parse(s.reminder_days) : null,
          whatsapp_text: renderText(settings.whatsapp, { ...s, name, email, phone, plan, tags }, day),
        })),
      periods: db.all("SELECT * FROM periods ORDER BY id DESC"),
      settings,
      appriseDefault: config.appriseUrl,
      messages: db.all("SELECT * FROM messages ORDER BY id DESC LIMIT 10"),
    });
  });

  api.post("/customers", (req, res) => {
    const c = identified(customerInput(req.body));
    res.status(201).json({ id: addCustomer({ ...c, referredBy: referrer(req.body.referredById) }) });
  });
  api.put("/customers/:id", (req, res) => {
    const { id } = find("customers", req.params.id, "Kunde");
    const known = db.get("SELECT username FROM subscriptions WHERE customer_id = ? AND username <> '' LIMIT 1", id);
    const c = identified(customerInput(req.body), known?.username);
    db.run(
      "UPDATE customers SET name = ?, email = ?, phone = ?, note = ?, referred_by_id = ? WHERE id = ?",
      c.name, c.email, c.phone, c.note, referrer(req.body.referredById, id), id
    );
    res.json({ ok: true });
  });
  api.delete("/customers/:id", (req, res) => {
    db.run("DELETE FROM customers WHERE id = ?", find("customers", req.params.id, "Kunde").id);
    res.json({ ok: true });
  });

  const planInput = (b, id = 0) => {
    const p = { name: text(b?.name, "Bezeichnung", { required: true }), price: cents(b?.priceCents), months: term(b?.months), tags: tagList(b?.tags) };
    if (db.get("SELECT 1 FROM plans WHERE name = ? AND id <> ?", p.name, id)) {
      throw new Invalid(`Die Abo-Art „${p.name}“ gibt es schon.`);
    }
    return p;
  };
  api.post("/plans", (req, res) => {
    const p = planInput(req.body);
    const r = db.run("INSERT INTO plans (name, price_cents, months, tags) VALUES (?, ?, ?, ?)", p.name, p.price, p.months, p.tags);
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  });
  api.put("/plans/:id", (req, res) => {
    const { id } = find("plans", req.params.id, "Abo-Art");
    const p = planInput(req.body, id);
    db.run(
      "UPDATE plans SET name = ?, price_cents = ?, months = ?, tags = ?, archived = ? WHERE id = ?",
      p.name, p.price, p.months, p.tags, req.body.archived === true ? 1 : 0, id
    );
    res.json({ ok: true });
  });
  api.delete("/plans/:id", (req, res) => {
    const { id } = find("plans", req.params.id, "Abo-Art");
    if (db.get("SELECT 1 FROM subscriptions WHERE plan_id = ?", id)) {
      throw new Invalid("Diese Abo-Art wird noch verwendet. Du kannst sie stattdessen ausblenden.", 409);
    }
    db.run("DELETE FROM plans WHERE id = ?", id);
    res.json({ ok: true });
  });

  api.post("/subscriptions", (req, res) => {
    const b = req.body ?? {};
    const customer = b.customerId ? null : identified(customerInput(b.customer), text(b.username, "Username"));
    if (b.customerId) find("customers", b.customerId, "Kunde");
    if (customer) customer.referredBy = referrer(b.customer?.referredById);
    const plan = find("plans", b.planId, "Abo-Art");
    const from = date(b.startsOn, "Beginn");
    const to = date(b.expiresOn, "Ablaufdatum");
    if (to < from) throw new Invalid("Das Ablaufdatum liegt vor dem Beginn.");
    const s = {
      planId: plan.id,
      username: text(b.username, "Username"),
      price: cents(b.priceCents),
      months: term(b.months),
      expires: to,
      note: text(b.note, "Notiz", { max: 2000 }),
      days: daysOrNull(b.reminderDays),
      managedBy: manager(b.managedById, Number(b.customerId)),
    };
    const id = db.tx(() => {
      const subscriptionId = addSubscription({ ...s, customerId: customer ? addCustomer(customer) : Number(b.customerId) });
      addPeriod(subscriptionId, { from, to, amount: s.price, paid: b.paid === true, paidOn: today() });
      return subscriptionId;
    });
    res.status(201).json({ id });
  });

  api.put("/subscriptions/:id", (req, res) => {
    const { id, customer_id: customerId } = find("subscriptions", req.params.id, "Abo");
    const b = req.body ?? {};
    const plan = find("plans", b.planId, "Abo-Art");
    const expires = date(b.expiresOn, "Ablaufdatum");
    const period = lastPeriod(id);
    if (period?.from_on && expires < period.from_on) throw new Invalid("Das Ablaufdatum liegt vor dem Beginn des laufenden Zeitraums.");
    const values = [plan.id, text(b.username, "Username"), cents(b.priceCents), term(b.months), expires, b.ended === true ? 1 : 0, text(b.note, "Notiz", { max: 2000 }), daysOrNull(b.reminderDays), manager(b.managedById, customerId)];
    db.tx(() => {
      db.run(
        `UPDATE subscriptions SET plan_id = ?, username = ?, price_cents = ?, months = ?, expires_on = ?, ended = ?, note = ?, reminder_days = ?, managed_by_id = ?
         WHERE id = ?`,
        ...values, id
      );
      if (period) db.run("UPDATE periods SET to_on = ? WHERE id = ?", expires, period.id);
    });
    res.json({ ok: true });
  });

  api.delete("/subscriptions/:id", (req, res) => {
    db.run("DELETE FROM subscriptions WHERE id = ?", find("subscriptions", req.params.id, "Abo").id);
    res.json({ ok: true });
  });

  api.post("/subscriptions/:id/renew", (req, res) => {
    const s = find("subscriptions", req.params.id, "Abo");
    const b = req.body ?? {};
    if (b.expectedExpiry !== s.expires_on) throw new Invalid("Das Abo wurde inzwischen geändert. Bitte neu laden.", 409);
    const from = b.fromToday === true ? today() : s.expires_on;
    const to = b.expiresOn == null ? addMonths(from, s.months) : date(b.expiresOn, "Ablaufdatum");
    if (to <= s.expires_on) throw new Invalid("Das neue Ablaufdatum muss nach dem bisherigen liegen.");
    const amount = b.priceCents == null ? s.price_cents : cents(b.priceCents);
    const paidOn = b.paid === true ? date(b.paidOn ?? today(), "Zahlungsdatum") : null;
    db.tx(() => {
      addPeriod(s.id, { from, to, amount, paid: b.paid === true, paidOn });
      db.run("UPDATE subscriptions SET expires_on = ?, ended = 0 WHERE id = ?", to, s.id);
    });
    res.json({ expiresOn: to });
  });

  api.post("/subscriptions/:id/undo-renewal", (req, res) => {
    const s = find("subscriptions", req.params.id, "Abo");
    const [last, previous] = db.all("SELECT * FROM periods WHERE subscription_id = ? ORDER BY id DESC LIMIT 2", s.id);
    if (!previous) throw new Invalid("Es gibt keine Verlängerung, die sich zurücknehmen lässt.", 409);
    db.tx(() => {
      db.run("DELETE FROM periods WHERE id = ?", last.id);
      db.run("UPDATE subscriptions SET expires_on = ? WHERE id = ?", previous.to_on, s.id);
    });
    res.json({ expiresOn: previous.to_on });
  });

  api.put("/periods/:id/payment", (req, res) => {
    const p = find("periods", req.params.id, "Zeitraum");
    const paid = req.body?.paid === true;
    const paidOn = paid ? date(req.body.paidOn ?? today(), "Zahlungsdatum") : null;
    const amount = req.body?.amountCents == null ? p.amount_cents : cents(req.body.amountCents);
    db.run("UPDATE periods SET paid = ?, paid_on = ?, amount_cents = ? WHERE id = ?", paid ? 1 : 0, paidOn, amount, p.id);
    res.json({ ok: true });
  });

  api.put("/settings", (req, res) => {
    const b = req.body ?? {};
    const appriseUrl = text(b.appriseUrl, "Apprise-Adresse", { max: 500 });
    if (appriseUrl && !(URL.canParse(appriseUrl) && /^https?:$/.test(new URL(appriseUrl).protocol))) {
      throw new Invalid("Die Apprise-Adresse muss mit http:// oder https:// beginnen.");
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time ?? "")) throw new Invalid("Die Uhrzeit ist ungültig.");
    db.saveSettings({
      enabled: b.enabled === true,
      days: reminderDays(b.days),
      time: b.time,
      mode: b.mode === "digest" ? "digest" : "single",
      title: text(b.title, "Titel", { required: true }),
      body: text(b.body, "Text", { required: true, max: 2000 }),
      whatsapp: text(b.whatsapp, "WhatsApp-Text", { max: 1000 }),
      appriseUrl,
      appriseTargets: text(b.appriseTargets, "Ziele", { max: 2000 }),
      appriseTag: text(b.appriseTag, "Tag"),
    });
    res.json({ ok: true });
  });

  api.post("/reminders/test", async (_req, res) => {
    const error = await reminders.send({ title: "Subscription-Planer", body: "Testnachricht: Apprise ist richtig eingerichtet." });
    if (error) return res.status(502).json({ error });
    res.json({ ok: true });
  });
  api.post("/reminders/run", async (_req, res) => {
    const result = await reminders.run();
    if (result.error) return res.status(502).json({ error: result.error });
    res.json(result);
  });

  api.post("/import", (req, res) => {
    const { rows, paid } = req.body ?? {};
    if (!Array.isArray(rows) || !rows.length || rows.length > 5000) throw new Invalid("Keine Einträge zum Importieren.");
    const key = (c, username) => (c.name ? ["name", c.name, c.email] : ["username", username, c.email]).map((v) => v.toLowerCase()).join("\u0000");
    const result = db.tx(() => {
      const customers = new Map(
        db
          .all("SELECT c.id, c.name, c.email, coalesce(s.username, '') AS username FROM customers c LEFT JOIN subscriptions s ON s.customer_id = c.id")
          .map((c) => [key(c, c.username), c.id])
      );
      let added = 0;
      let skipped = 0;
      let updated = 0;
      rows.forEach((r, i) => {
        try {
          const username = text(r.username, "Username");
          const c = identified(customerInput(r), username);
          const note = c.note;
          const expires = date(r.expiresOn, "Ablaufdatum");
          const price = cents(r.priceCents);
          const months = term(r.months);
          const planName = text(r.plan, "Abo-Art", { required: true });
          let plan = db.get("SELECT * FROM plans WHERE name = ?", planName);
          if (!plan) {
            db.run("INSERT INTO plans (name, price_cents, months) VALUES (?, ?, ?)", planName, price, months);
            plan = db.get("SELECT * FROM plans WHERE name = ?", planName);
          }
          let customerId = customers.get(key(c, username));
          if (!customerId) {
            customerId = addCustomer({ ...c, note: "" });
            customers.set(key(c, username), customerId);
          } else {
            const existing = db.get(
              "SELECT id, note FROM subscriptions WHERE customer_id = ? AND plan_id = ? AND expires_on = ? AND username = ? COLLATE NOCASE",
              customerId, plan.id, expires, username
            );
            if (existing && note && !existing.note) {
              db.run("UPDATE subscriptions SET note = ? WHERE id = ?", note, existing.id);
              updated += 1;
              return;
            }
            if (existing) {
              skipped += 1;
              return;
            }
          }
          const id = addSubscription({ customerId, planId: plan.id, username, price, months, expires, note, days: null });
          addPeriod(id, { from: null, to: expires, amount: price, paid: paid === true, paidOn: null });
          added += 1;
        } catch (e) {
          if (e instanceof Invalid) throw new Invalid(`Eintrag ${i + 1}: ${e.message}`);
          throw e;
        }
      });
      return { added, skipped, updated };
    });
    res.json(result);
  });

  api.use((_req, res) => res.status(404).json({ error: "Nicht gefunden." }));
  return api;
}
