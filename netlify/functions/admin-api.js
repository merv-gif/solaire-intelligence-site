// Admin actions behind the /admin password.
//   status  — is the Yoco webhook registered, and do we hold its signing secret?
//   connect — register (or re-register) the webhook with Yoco and keep the secret in Upstash
//   orders  — recent web-store orders
// The webhook secret never leaves the server.

import { cmd } from "./lib/kv.js";
import { listOrders } from "./lib/orders.js";

const SITE = "https://solaire-intelligence.co.za";
const HOOK_URL = `${SITE}/.netlify/functions/yoco-webhook`;
const YOCO = "https://payments.yoco.com/api/webhooks";

const json = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

async function yoco(path = "", init = {}) {
  const res = await fetch(`${YOCO}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${process.env.YOCO_SECRET_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error(`Yoco ${init.method || "GET"} webhooks → ${res.status} ${typeof data === "string" ? data : JSON.stringify(data)}`);
  return data;
}

// Yoco's list response is an object wrapping an array; find it whatever the key is.
function hooksFrom(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") {
    for (const v of Object.values(data)) if (Array.isArray(v)) return v;
  }
  return [];
}

async function status() {
  const keyMode = /^sk_live/.test(process.env.YOCO_SECRET_KEY || "") ? "live" : (process.env.YOCO_SECRET_KEY ? "test" : "missing");
  let hooks = [];
  let error = null;
  try { hooks = hooksFrom(await yoco()); } catch (err) { error = err.message; }
  const ours = hooks.filter((h) => h.url === HOOK_URL);
  let hasSecret = /^whsec_[A-Za-z0-9+/=]{16,}$/.test((process.env.YOCO_WEBHOOK_SECRET || "").trim());
  try { if (!hasSecret) hasSecret = !!(await cmd("GET", "yoco:webhook_secret")); } catch { /* store down */ }
  return {
    keyMode,
    registered: ours.length > 0,
    hasSecret,
    connected: ours.length > 0 && hasSecret,
    others: hooks.filter((h) => h.url !== HOOK_URL).map((h) => h.url),
    error,
  };
}

async function connect() {
  const hooks = hooksFrom(await yoco());
  // A secret is only shown at creation, so replace any existing registration of our URL.
  for (const h of hooks.filter((h) => h.url === HOOK_URL && h.id)) {
    await yoco(`/${encodeURIComponent(h.id)}`, { method: "DELETE" });
  }
  const created = await yoco("", {
    method: "POST",
    body: JSON.stringify({ name: "solaire-intelligence-site", url: HOOK_URL }),
  });
  const secret = created?.secret;
  if (!secret) throw new Error("Yoco registered the webhook but returned no secret");
  await cmd("SET", "yoco:webhook_secret", secret);
  return status();
}

export async function handler(event) {
  if (event.httpMethod !== "POST") return json(405, { error: "Method Not Allowed" });
  let body;
  try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "Invalid JSON" }); }

  const pw = process.env.ADMIN_PASSWORD;
  if (!pw || body.password !== pw) return json(401, { error: "Wrong password" });

  try {
    if (body.action === "status")  return json(200, await status());
    if (body.action === "connect") return json(200, await connect());
    if (body.action === "orders")  return json(200, { orders: await listOrders(40) });
    return json(400, { error: "Unknown action" });
  } catch (err) {
    console.error("admin-api %s:", body.action, err.message);
    return json(500, { error: err.message });
  }
}
