import { createApp } from "../src/index.js";
import { loadConfig } from "../src/config.js";

export async function serve(env = {}, options = {}) {
  const config = loadConfig({ AUTH_DISABLED: "true", DB_PATH: ":memory:", ...env });
  const ctx = createApp(config, { log: {}, ...options });
  const server = await new Promise((resolve) => {
    const s = ctx.app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(`${base}/api${path}`, {
      method,
      headers: { "x-abo-client": "1", "Content-Type": "application/json", ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json() };
  };
  return { ...ctx, config, base, call, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => { ctx.db.close(); r(); }); }) };
}
