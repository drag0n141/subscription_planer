import assert from "node:assert/strict";
import { createSign, generateKeyPairSync, randomUUID } from "node:crypto";
import http from "node:http";
import { test } from "node:test";
import { safeRedirect } from "../src/auth.js";
import { serve } from "./helpers.js";

async function identityProvider() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const codes = new Map();
  const encode = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const server = http.createServer(async (req, res) => {
    const issuer = `http://127.0.0.1:${server.address().port}`;
    const url = new URL(req.url, issuer);
    const json = (o) => res.setHeader("Content-Type", "application/json").end(JSON.stringify(o));
    if (url.pathname === "/.well-known/openid-configuration") {
      return json({
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
        response_types_supported: ["code"],
        id_token_signing_alg_values_supported: ["RS256"],
      });
    }
    if (url.pathname === "/jwks") return json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k", alg: "RS256", use: "sig" }] });
    if (url.pathname === "/authorize") {
      const code = randomUUID();
      codes.set(code, url.searchParams.get("nonce"));
      const target = new URL(url.searchParams.get("redirect_uri"));
      target.searchParams.set("code", code);
      target.searchParams.set("state", url.searchParams.get("state"));
      return res.writeHead(302, { Location: target.href }).end();
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    const now = Math.floor(Date.now() / 1000);
    const payload = { iss: issuer, aud: "abo", sub: "1", name: "Erika", nonce: codes.get(new URLSearchParams(body).get("code")), iat: now, exp: now + 60 };
    const unsigned = `${encode({ alg: "RS256", kid: "k" })}.${encode(payload)}`;
    const signature = createSign("RSA-SHA256").update(unsigned).sign(privateKey, "base64url");
    json({ access_token: "x", token_type: "Bearer", id_token: `${unsigned}.${signature}` });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { issuer: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

const cookieOf = (res, name) => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(";")[0];

test("login, session and logout", async (t) => {
  const idp = await identityProvider();
  t.after(idp.close);
  const s = await serve({ AUTH_DISABLED: "", APP_URL: "http://app.test", OIDC_ISSUER_URL: idp.issuer, OIDC_CLIENT_ID: "abo", OIDC_CLIENT_SECRET: "geheim", OIDC_ALLOW_HTTP: "true" });
  t.after(s.close);
  const get = (path, cookie) => fetch(s.base + path, { redirect: "manual", headers: cookie ? { cookie } : {} });

  assert.equal((await get("/api/state")).status, 401);
  assert.equal((await get("/app.js")).status, 302);
  assert.match((await get("/")).headers.get("location"), /^\/login/);
  assert.equal((await get("/login")).status, 200);
  assert.equal((await get("/style.css")).status, 200);
  assert.equal((await get("/fonts/hanken-latin.woff2")).status, 200);
  assert.equal((await get("/fonts/hanken-latin-ext.woff2")).status, 200);
  assert.equal((await get("/healthz")).status, 200);

  const started = await get("/api/auth/oidc/initiate?redirect=/");
  const login = cookieOf(started, "abo_login");
  const authorized = await fetch(started.headers.get("location"), { redirect: "manual" });
  const callback = new URL(authorized.headers.get("location"));
  assert.match((await get(callback.pathname + callback.search)).headers.get("location"), /error=expired/);

  const done = await get(callback.pathname + callback.search, login);
  assert.equal(done.headers.get("location"), "/");
  const session = cookieOf(done, "abo_session");
  const state = await get("/api/state", session);
  assert.equal(state.status, 200);
  assert.equal((await state.json()).user.name, "Erika");
  assert.match((await get(callback.pathname + callback.search, login)).headers.get("location"), /error=expired/);

  await fetch(`${s.base}/api/auth/logout`, { method: "POST", headers: { cookie: session, "x-abo-client": "1" } });
  assert.equal((await get("/api/state", session)).status, 401);
});

test("return targets stay inside the app", () => {
  for (const bad of ["https://evil.test/", "//evil.test", "/\\evil.test", "/api/state", "/login?x=1", undefined]) {
    assert.equal(safeRedirect(bad, "https://app.test"), "/");
  }
  assert.equal(safeRedirect("/?a=1", "https://app.test"), "/?a=1");
});
