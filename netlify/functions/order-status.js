// Thank-you page backstop: "is order <ref> paid?"
// If the webhook hasn't confirmed it yet, ask Yoco for the checkout directly and, if it's
// completed, run the same fulfil() step (mails + stock). fulfil() runs once per checkout.

import { getOrder, fulfil } from "./lib/orders.js";

const json = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

const maskEmail = (e = "") => e.replace(/^(.)(.*)(@.*)$/, (_, a, b, c) => a + "•".repeat(Math.min(b.length, 6)) + c);

function view(o) {
  return {
    status: o.status === "paid" ? "paid" : "pending",
    ref: o.ref,
    items: o.items,
    amount: o.amount,
    firstName: String(o.name || "").trim().split(/\s+/)[0] || "",
    email: maskEmail(o.email || ""),
    backorder: o.backorder || "",
  };
}

async function yocoCheckout(id) {
  const key = process.env.YOCO_SECRET_KEY;
  if (!key || !id) return null;
  const res = await fetch(`https://payments.yoco.com/api/checkouts/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  if (!res.ok) {
    console.warn("Yoco GET checkout %s → %s", id, res.status);
    return null;
  }
  return res.json();
}

export async function handler(event) {
  const ref = (event.queryStringParameters?.ref || "").trim();
  if (!/^SI-\d{6}-[A-Z0-9]{4,8}$/.test(ref)) return json(400, { error: "bad ref" });

  let o;
  try { o = await getOrder(ref); } catch (err) {
    console.error("order-status lookup:", err.message);
    return json(503, { status: "unknown" });
  }
  if (!o) return json(404, { status: "unknown" });
  if (o.status === "paid") return json(200, view(o));

  try {
    const c = await yocoCheckout(o.checkoutId);
    if (c && c.status === "completed") {
      const r = await fulfil({
        checkoutId: c.id,
        paymentId: c.paymentId,
        amount: c.amount,
        metadata: { ...(c.metadata || {}), ref },
        mode: c.processingMode,
        source: "thank-you page",
      });
      if (r.order) return json(200, view(r.order));
      const fresh = await getOrder(ref);
      return json(200, view(fresh || o));
    }
  } catch (err) {
    console.error("order-status Yoco check:", err.message);
  }
  return json(200, view(o));
}
