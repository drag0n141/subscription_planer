import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { MIGRATIONS, openDb } from "../src/db.js";

test("the username moves from the customer to each subscription", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subscription-planer-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const file = path.join(dir, "old.sqlite");
  const old = new DatabaseSync(file);
  old.exec(`${MIGRATIONS[0]}; PRAGMA user_version = 1;
    INSERT INTO customers (id, name, username) VALUES (1, 'Erika', 'erika');
    INSERT INTO plans (id, name, price_cents, months) VALUES (1, 'Jahresabo', 6000, 12);
    INSERT INTO subscriptions (customer_id, plan_id, price_cents, months, expires_on) VALUES (1, 1, 6000, 12, '2027-01-01'), (1, 1, 6000, 12, '2027-02-01');`);
  old.close();
  const db = openDb(file);
  t.after(db.close);
  assert.deepEqual(db.all("SELECT username FROM subscriptions").map((r) => r.username), ["erika", "erika"]);
  assert.equal("username" in db.get("SELECT * FROM customers"), false);
});
