import { createHash, randomBytes } from "node:crypto";
import * as oidc from "openid-client";
import { loginPage } from "./login-page.js";

const SESSION = "abo_session";
const LOGIN = "abo_login";
const LOGIN_PATH = "/api/auth/oidc";
const LOGIN_TTL = 600;
const MAX_LOGINS = 1000;

const hash = (token) => createHash("sha256").update(token).digest("base64url");
const nowSeconds = () => Math.floor(Date.now() / 1000);

function readCookie(req, name) {
  for (const part of String(req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return "";
}

export function safeRedirect(value, appUrl) {
  if (typeof value !== "string" || /[\r\n\\]/.test(value)) return "/";
  try {
    const app = new URL(appUrl);
    const u = new URL(value, app);
    const target = u.pathname + u.search;
    if (u.origin !== app.origin || target.startsWith("//") || /^\/(api|login)(\/|\?|$)/.test(target)) return "/";
    return target;
  } catch {
    return "/";
  }
}

export function requireClientHeader(req, res, next) {
  if (["GET", "HEAD"].includes(req.method) || req.get("x-abo-client") === "1") return next();
  res.status(403).json({ error: "Anfrage nicht erlaubt." });
}

export function setupAuth(app, config, db, log = console) {
  const { oidc: oc } = config;
  const logins = new Map();
  let discovery = null;

  const errors = {
    unavailable: `${oc.providerName} ist nicht erreichbar oder falsch konfiguriert.`,
    denied: `${oc.providerName} hat die Anmeldung abgelehnt.`,
    expired: "Die Anmeldung ist abgelaufen. Bitte erneut anmelden.",
    rejected: `${oc.providerName} hat die Anmeldung nicht bestätigt. Bitte erneut anmelden.`,
  };

  const cookie = (res, name, value, maxAge, path = "/") =>
    res.cookie(name, value, { maxAge: maxAge * 1000, path, httpOnly: true, sameSite: "lax", secure: config.secureCookies });

  const configuration = () => {
    discovery ??= oidc
      .discovery(
        new URL(oc.issuer),
        oc.clientId,
        undefined,
        oc.clientSecret ? oidc.ClientSecretPost(oc.clientSecret) : oidc.None(),
        oc.allowHttp ? { execute: [oidc.allowInsecureRequests] } : undefined
      )
      .catch((e) => {
        discovery = null;
        throw e;
      });
    return discovery;
  };

  const session = (req) => {
    const token = readCookie(req, SESSION);
    return token ? db.get("SELECT * FROM sessions WHERE id = ? AND expires_at > ?", hash(token), nowSeconds()) : null;
  };

  const fail = (res, key) => res.redirect(`/login?error=${key}`);

  app.get("/login", (req, res) => {
    if (config.authDisabled) return res.redirect("/");
    const key = String(req.query.error || "");
    res.set("Cache-Control", "no-store").type("html").send(
      loginPage({
        providerName: oc.providerName,
        error: Object.hasOwn(errors, key) ? errors[key] : "",
        loggedOut: req.query.loggedout === "1",
        redirect: safeRedirect(req.query.redirect, config.appUrl),
      })
    );
  });

  app.post("/api/auth/logout", requireClientHeader, (req, res) => {
    const token = readCookie(req, SESSION);
    if (token) db.run("DELETE FROM sessions WHERE id = ?", hash(token));
    cookie(res, SESSION, "", 0);
    res.json({ ok: true });
  });

  if (!config.authDisabled) {
    app.get("/api/auth/oidc/initiate", async (req, res) => {
      try {
        const cfg = await configuration();
        for (const [id, l] of logins) if (l.expires < Date.now() || logins.size >= MAX_LOGINS) logins.delete(id);
        const id = randomBytes(32).toString("base64url");
        const login = {
          state: oidc.randomState(),
          nonce: oidc.randomNonce(),
          verifier: oidc.randomPKCECodeVerifier(),
          redirect: safeRedirect(req.query.redirect, config.appUrl),
          expires: Date.now() + LOGIN_TTL * 1000,
        };
        logins.set(id, login);
        cookie(res, LOGIN, id, LOGIN_TTL, LOGIN_PATH);
        const url = oidc.buildAuthorizationUrl(cfg, {
          redirect_uri: config.redirectUri,
          scope: oc.scopes,
          state: login.state,
          nonce: login.nonce,
          code_challenge: await oidc.calculatePKCECodeChallenge(login.verifier),
          code_challenge_method: "S256",
        });
        res.redirect(url.href);
      } catch (e) {
        log.error?.("OIDC-Start fehlgeschlagen:", e.message);
        fail(res, "unavailable");
      }
    });

    app.get("/api/auth/oidc/callback", async (req, res) => {
      const id = readCookie(req, LOGIN);
      const login = logins.get(id);
      logins.delete(id);
      cookie(res, LOGIN, "", 0, LOGIN_PATH);
      if (!login || login.expires < Date.now() || login.state !== req.query.state) return fail(res, "expired");
      if (req.query.error) return fail(res, "denied");
      try {
        const cfg = await configuration();
        const tokens = await oidc.authorizationCodeGrant(cfg, new URL(req.originalUrl, config.appUrl), {
          pkceCodeVerifier: login.verifier,
          expectedState: login.state,
          expectedNonce: login.nonce,
          idTokenExpected: true,
        });
        const claims = tokens.claims();
        const name = String(claims.name || claims.preferred_username || claims.email || claims.sub).slice(0, 120);
        const token = randomBytes(32).toString("base64url");
        db.run("DELETE FROM sessions WHERE expires_at <= ?", nowSeconds());
        db.run(
          "INSERT INTO sessions (id, name, expires_at) VALUES (?, ?, ?)",
          hash(token),
          name,
          nowSeconds() + config.sessionTtlSeconds
        );
        cookie(res, SESSION, token, config.sessionTtlSeconds);
        res.redirect(login.redirect);
      } catch (e) {
        log.error?.("OIDC-Callback fehlgeschlagen:", e.message);
        fail(res, "rejected");
      }
    });
  }

  return function requireAuth(req, res, next) {
    const user = config.authDisabled ? { name: "Entwicklung" } : session(req);
    if (user) {
      req.user = { name: user.name };
      return next();
    }
    if (req.path.startsWith("/api/")) return res.status(401).json({ error: "Nicht angemeldet." });
    res.redirect(`/login?redirect=${encodeURIComponent(req.originalUrl)}`);
  };
}
