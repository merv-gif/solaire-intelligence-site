// Yoco webhook receiver — Yoco tells us a payment succeeded.
// The thank-you page also checks Yoco directly (order-status.js), so a webhook outage
// can't stop confirmations; lib/orders.js fulfil() makes sure only one of them acts.
//
// Signing secret: YOCO_WEBHOOK_SECRET if it is a real whsec_ value, otherwise the one the
// admin page's "Connect Yoco" button stored in Upstash (yoco-setup.js).
//
// Yoco signs with the Standard Webhooks scheme:
//   signedContent = "<webhook-id>.<webhook-timestamp>.<raw body>"
//   signature     = base64( HMAC-SHA256( base64decode(secret minus "whsec_"), signedContent ) )
//   the webhook-signature header is a space-separated list of "v1,<sig>"

import crypto from "node:crypto";
import { cmd } from "./lib/kv.js";
import { fulfil } from "./lib/orders.js";

const realSecret = (v) => typeof v === "string" && /^whsec_[A-Za-z0-9+/=]{16,}$/.test(v.trim());

async function signingSecrets() {
  const out = [];
  if (realSecret(process.env.YOCO_WEBHOOK_SECRET)) out.push(process.env.YOCO_WEBHOOK_SECRET.trim());
  try {
    const stored = await cmd("GET", "yoco:webhook_secret");
    if (realSecret(stored) && !out.includes(stored)) out.push(stored);
  } catch (err) { console.error("Could not read stored webhook secret:", err.message); }
  return out;
}

const TOLERANCE_SECONDS = 3 * 60;

function timingSafeEqual(a, b) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

function verify(rawBody, headers, secret) {
  const id        = headers["webhook-id"];
  const timestamp = headers["webhook-timestamp"];
  const sigHeader = headers["webhook-signature"];
  if (!id || !timestamp || !sigHeader) return "missing signature headers";

  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(age) || age > TOLERANCE_SECONDS) return "timestamp outside tolerance";

  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = crypto
    .createHmac("sha256", key)
    .update(`${id}.${timestamp}.${rawBody}`)
    .digest("base64");

  const provided = sigHeader.split(" ").map(p => p.split(",")[1]).filter(Boolean);
  return provided.some(sig => timingSafeEqual(sig, expected)) ? null : "signature mismatch";
}


export async function handler(event) {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method Not Allowed" };
  }

  const secrets = await signingSecrets();
  if (!secrets.length) {
    console.error("No Yoco webhook secret — press Connect Yoco on /admin");
    return { statusCode: 500, body: "Not configured" };
  }

  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;

  // Netlify lowercases header names.
  const failures = secrets.map((s) => verify(rawBody, event.headers, s));
  if (failures.every(Boolean)) {
    console.warn("Rejected Yoco webhook:", failures.join(" / "));
    return { statusCode: 401, body: "Invalid signature" };
  }

  let evt;
  try {
    evt = JSON.parse(rawBody);
  } catch {
    return { statusCode: 400, body: "Invalid JSON" };
  }

  // Acknowledge anything we don't act on, so Yoco stops retrying it.
  if (evt.type !== "payment.succeeded") {
    return { statusCode: 200, body: "ignored" };
  }

  const p = evt.payload || {};
  const m = p.metadata || {};
  const result = await fulfil({
    checkoutId: m.checkoutId || p.checkoutId || null,
    paymentId: p.id,
    amount: p.amount,
    metadata: m,
    mode: p.mode,
    source: "webhook",
  });
  if (result.already) console.log("Payment %s already confirmed via the thank-you page", p.id);

  // Always 200 once the signature checked out — a mail failure must not make Yoco retry.
  return { statusCode: 200, body: "ok" };
}
