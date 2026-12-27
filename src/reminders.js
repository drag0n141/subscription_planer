import { daysBetween, germanDate, localDate, localTime, whenText } from "./dates.js";

const RETRY_MS = 15 * 60_000;
const MAX_LATE_DAYS = 7;
const euro = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });

export const fill = (template, values) =>
  template
    .replace(/\{(\w+)\}/g, (match, key) => (Object.hasOwn(values, key) ? values[key] : match))
    .replace(/ ?\(\)/g, "")
    .replace(/ ,/g, ",");

export const DETAILS = `
  SELECT s.*, c.name, c.email, c.phone, p.name AS plan, p.tags
  FROM subscriptions s
  JOIN customers c ON c.id = s.customer_id
  JOIN plans p ON p.id = s.plan_id
`;

export function findDue(db, today) {
  const { days: defaults } = db.getSettings();
  const rows = db.all(`${DETAILS} WHERE s.ended = 0 ORDER BY s.expires_on, c.name`);
  const due = [];
  for (const row of rows) {
    const left = daysBetween(today, row.expires_on);
    const days = row.reminder_days ? JSON.parse(row.reminder_days) : defaults;
    const reached = days.filter((d) => left <= d);
    if (!reached.length) continue;
    const latest = Math.min(...reached);
    if (left < 0 && latest - left > MAX_LATE_DAYS) continue;
    const sent = db.get(
      "SELECT 1 FROM reminders_sent WHERE subscription_id = ? AND expires_on = ? AND days = ?",
      row.id,
      row.expires_on,
      latest
    );
    if (!sent) due.push({ ...row, left, reached });
  }
  return due;
}

const valuesOf = (s) => ({
  name: s.name || s.username || s.email || s.phone,
  vorname: s.name.split(/\s+/)[0],
  username: s.username,
  email: s.email,
  telefon: s.phone,
  abo: s.plan,
  tags: s.tags,
  preis: euro.format(s.price_cents / 100),
  ablauf: germanDate(s.expires_on),
  tage: String(s.left),
  wann: whenText(s.left),
});

const render = (template, subscription) => {
  const text = fill(template, valuesOf(subscription));
  const { name, username } = subscription;
  return name || !username ? text : text.replaceAll(`${username} (${username})`, username);
};

export const renderText = (template, subscription, today) =>
  render(template, { ...subscription, left: daysBetween(today, subscription.expires_on) });

export function createReminders(db, config, { log = console, now = () => new Date(), fetchFn = fetch } = {}) {
  let running = null;
  let retryAt = 0;

  async function send({ title, body, type = "info" }) {
    const s = db.getSettings();
    const url = s.appriseUrl || config.appriseUrl;
    let error = null;
    try {
      if (!url) throw new Error("Keine Apprise-Adresse eingetragen.");
      const payload = { title, body, type, format: "text" };
      if (s.appriseTargets) payload.urls = s.appriseTargets;
      if (s.appriseTag) payload.tag = s.appriseTag;
      const res = await fetchFn(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30_000),
      });
      if (res.status === 204) throw new Error("Apprise kennt für diese Adresse oder diesen Tag kein Ziel.");
      if (!res.ok) throw new Error(`Apprise antwortet mit HTTP ${res.status}.`);
    } catch (e) {
      error = e.name === "TimeoutError" ? "Apprise antwortet nicht." : e.cause?.code ? `Apprise nicht erreichbar (${e.cause.code}).` : e.message;
      log.error?.("Erinnerung nicht gesendet:", error);
    }
    db.run("INSERT INTO messages (sent_at, title, error) VALUES (?, ?, ?)", now().toISOString(), title, error);
    db.run("DELETE FROM messages WHERE id NOT IN (SELECT id FROM messages ORDER BY id DESC LIMIT 100)");
    return error;
  }

  const markSent = (item) =>
    db.tx(() => {
      for (const d of item.reached) {
        db.run(
          `INSERT OR IGNORE INTO reminders_sent (subscription_id, expires_on, days)
           SELECT id, ?, ? FROM subscriptions WHERE id = ?`,
          item.expires_on,
          d,
          item.id
        );
      }
    });

  async function runOnce() {
    const s = db.getSettings();
    const due = findDue(db, localDate(now()));
    if (!due.length) return { sent: 0, error: null };
    const typeOf = (items) => (items.some((i) => i.left <= 0) ? "warning" : "info");
    const groups = s.mode === "digest" ? [due] : due.map((item) => [item]);
    let sent = 0;
    let firstError = null;
    for (const items of groups) {
      const digest = s.mode === "digest" && items.length > 1;
      const title = digest ? `${items.length} Abos ${items.some((i) => i.left < 0) ? "laufen ab oder sind abgelaufen" : "laufen ab"}` : render(s.title, items[0]);
      const body = items.map((i) => render(s.body, i)).join("\n");
      const error = await send({ title, body, type: typeOf(items) });
      if (error) {
        firstError ??= error;
      } else {
        items.forEach(markSent);
        sent += items.length;
      }
    }
    return { sent, error: firstError };
  }

  function run() {
    running ??= runOnce().finally(() => {
      running = null;
    });
    return running;
  }

  async function tick() {
    const s = db.getSettings();
    const date = now();
    const today = localDate(date);
    if (!s.enabled || !(s.appriseUrl || config.appriseUrl)) return;
    if (localTime(date) < s.time || db.getSetting("lastRun") === today || date.getTime() < retryAt) return;
    const { error } = await run();
    if (error) retryAt = date.getTime() + RETRY_MS;
    else db.setSetting("lastRun", today);
  }

  return { run, tick, send };
}
