import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const MIGRATIONS = [
  `
  CREATE TABLE customers (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    username TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE plans (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    price_cents INTEGER NOT NULL,
    months INTEGER NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE subscriptions (
    id INTEGER PRIMARY KEY,
    customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
    price_cents INTEGER NOT NULL,
    months INTEGER NOT NULL,
    expires_on TEXT NOT NULL,
    ended INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    reminder_days TEXT
  );
  CREATE INDEX subscriptions_customer ON subscriptions(customer_id);
  CREATE TABLE periods (
    id INTEGER PRIMARY KEY,
    subscription_id INTEGER NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
    from_on TEXT,
    to_on TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    paid INTEGER NOT NULL DEFAULT 0,
    paid_on TEXT
  );
  CREATE INDEX periods_subscription ON periods(subscription_id);
  CREATE TABLE reminders_sent (
    subscription_id INTEGER NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
    expires_on TEXT NOT NULL,
    days INTEGER NOT NULL,
    PRIMARY KEY (subscription_id, expires_on, days)
  ) WITHOUT ROWID;
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY,
    sent_at TEXT NOT NULL,
    title TEXT NOT NULL,
    error TEXT
  );
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  ) WITHOUT ROWID;
  `,
  `
  ALTER TABLE subscriptions ADD COLUMN username TEXT NOT NULL DEFAULT '';
  UPDATE subscriptions SET username = (SELECT username FROM customers WHERE customers.id = subscriptions.customer_id);
  ALTER TABLE customers DROP COLUMN username;
  `,
  `
  ALTER TABLE customers ADD COLUMN referred_by_id INTEGER REFERENCES customers(id) ON DELETE SET NULL;
  ALTER TABLE subscriptions ADD COLUMN managed_by_id INTEGER REFERENCES customers(id) ON DELETE SET NULL;
  CREATE INDEX customers_referred_by ON customers(referred_by_id);
  CREATE INDEX subscriptions_managed_by ON subscriptions(managed_by_id);
  `,
  `
  ALTER TABLE plans ADD COLUMN tags TEXT NOT NULL DEFAULT '';
  `,
];

export const DEFAULT_SETTINGS = {
  enabled: true,
  days: [30, 7, 1],
  time: "09:00",
  mode: "single",
  title: "{name}: {abo} {wann}",
  body: "{abo} von {name} ({username}) {wann}. Ablaufdatum: {ablauf}, Preis: {preis}",
  whatsapp: "Hallo {vorname}, dein {abo} ({username}) {wann}. Ablaufdatum: {ablauf}. Möchtest du für {preis} verlängern?",
  appriseUrl: "",
  appriseTargets: "",
  appriseTag: "",
};

export function openDb(file) {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");

  const all = (sql, ...args) => raw.prepare(sql).all(...args);
  const get = (sql, ...args) => raw.prepare(sql).get(...args);
  const run = (sql, ...args) => raw.prepare(sql).run(...args);
  const tx = (fn) => {
    raw.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      raw.exec("COMMIT");
      return result;
    } catch (e) {
      raw.exec("ROLLBACK");
      throw e;
    }
  };

  const version = get("PRAGMA user_version").user_version;
  MIGRATIONS.slice(version).forEach((sql, i) =>
    tx(() => raw.exec(`${sql}; PRAGMA user_version = ${version + i + 1}`))
  );

  const getSetting = (key, fallback = null) => {
    const row = get("SELECT value FROM settings WHERE key = ?", key);
    return row ? JSON.parse(row.value) : fallback;
  };
  const setSetting = (key, value) =>
    run(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      key,
      JSON.stringify(value)
    );

  return {
    all,
    get,
    run,
    tx,
    getSetting,
    setSetting,
    getSettings: () => ({ ...DEFAULT_SETTINGS, ...getSetting("reminders", {}) }),
    saveSettings: (value) => setSetting("reminders", value),
    close: () => raw.close(),
  };
}
