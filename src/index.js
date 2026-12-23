import express from "express";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createApi } from "./api.js";
import { requireClientHeader, setupAuth } from "./auth.js";
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";
import { createReminders } from "./reminders.js";

const CSP =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const PUBLIC_FILES = ["style.css", "icon.svg"];
const FONTS = ["latin", "latin-ext"];

export function createApp(config, options = {}) {
  const { log = console, now } = options;
  const db = openDb(config.dbPath);
  const reminders = createReminders(db, config, options);
  const app = express();
  app.disable("x-powered-by");

  app.use((_req, res, next) => {
    res.set({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "Content-Security-Policy": CSP });
    next();
  });

  app.get("/healthz", (_req, res) => {
    db.get("SELECT 1");
    res.json({ ok: true });
  });
  for (const file of PUBLIC_FILES) {
    app.get(`/${file}`, (_req, res) => res.set("Cache-Control", "no-cache").sendFile(path.join(config.publicDir, file)));
  }

  for (const subset of FONTS) {
    const file = path.join(config.fontDir, `hanken-grotesk-${subset}-wght-normal.woff2`);
    app.get(`/fonts/hanken-${subset}.woff2`, (_req, res) => res.sendFile(file, { maxAge: "30d" }));
  }

  app.use(setupAuth(app, config, db, log));
  app.use("/api", requireClientHeader, createApi(db, reminders, config, now));
  app.use(express.static(config.publicDir, { setHeaders: (res) => res.set("Cache-Control", "no-cache") }));

  app.use((err, req, res, _next) => {
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) log.error?.("Fehler:", err.stack || err.message);
    res.status(status).json({ error: status === 500 ? "Interner Fehler. Details stehen im Server-Log." : err.message });
  });

  return { app, db, reminders };
}

export function start(env = process.env) {
  const config = loadConfig(env);
  const { app, db, reminders } = createApp(config);
  if (config.authDisabled) console.warn("WARNUNG: AUTH_DISABLED=true, die App läuft ohne Anmeldung.");

  const tick = () => reminders.tick().catch((e) => console.error("Erinnerungslauf fehlgeschlagen:", e.message));
  const timer = setInterval(tick, 60_000);
  tick();

  const server = app.listen(config.port, () => console.log(`Subscription-Planer läuft auf Port ${config.port}`));
  const shutdown = () => {
    clearInterval(timer);
    server.close(() => {
      db.close();
      process.exit(0);
    });
    server.closeIdleConnections();
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    start();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
