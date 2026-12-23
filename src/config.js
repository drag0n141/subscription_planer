import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const bool = (v) => ["1", "true", "yes", "on"].includes(String(v ?? "").toLowerCase());

const num = (name, v, fallback) => {
  if (v == null || v === "") return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`Ungültiger Wert für ${name}: ${v}`);
  return n;
};

export function loadConfig(env = process.env) {
  const cfg = {
    port: num("PORT", env.PORT, 8080),
    appUrl: String(env.APP_URL || "").replace(/\/+$/, ""),
    dbPath: env.DB_PATH || path.join(root, "data", "subscription-planer.sqlite"),
    publicDir: path.join(root, "public"),
    fontDir: path.join(root, "node_modules/@fontsource-variable/hanken-grotesk/files"),
    authDisabled: bool(env.AUTH_DISABLED),
    sessionTtlSeconds: Math.round(num("SESSION_TTL_HOURS", env.SESSION_TTL_HOURS, 168) * 3600),
    appriseUrl: env.APPRISE_URL || "",
    oidc: {
      providerName: env.OIDC_PROVIDER_NAME || "OIDC",
      issuer: env.OIDC_ISSUER_URL || "",
      clientId: env.OIDC_CLIENT_ID || "",
      clientSecret: env.OIDC_CLIENT_SECRET || "",
      scopes: env.OIDC_SCOPES || "openid profile email",
      allowHttp: bool(env.OIDC_ALLOW_HTTP),
    },
  };
  if (!cfg.authDisabled) {
    const missing = [];
    if (!cfg.appUrl) missing.push("APP_URL");
    if (!cfg.oidc.issuer) missing.push("OIDC_ISSUER_URL");
    if (!cfg.oidc.clientId) missing.push("OIDC_CLIENT_ID");
    if (missing.length) throw new Error(`Fehlende Konfiguration: ${missing.join(", ")}`);
  }
  if (cfg.appUrl) new URL(cfg.appUrl);
  cfg.secureCookies = cfg.appUrl.startsWith("https://");
  cfg.redirectUri = `${cfg.appUrl}/api/auth/oidc/callback`;
  return cfg;
}
