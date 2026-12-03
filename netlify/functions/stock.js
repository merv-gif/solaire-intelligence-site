// Stock endpoint. GET is public; POST updates one item (admin password).
// Storage and rules live in lib/stock-store.js.

import { STOCK_ITEMS, getAll, setItem } from "./lib/stock-store.js";

const json = (statusCode, body, extra = {}) => ({
  statusCode,
  headers: { "Content-Type": "application/json", ...extra },
  body: JSON.stringify(body),
});

export async function handler(event) {
  if (event.httpMethod === "GET") {
    return json(200, await getAll(), { "Cache-Control": "no-store" });
  }

  if (event.httpMethod === "POST") {
    let body;
    try { body = JSON.parse(event.body); } catch { return json(400, { error: "Invalid JSON" }); }

    const adminPassword = process.env.ADMIN_PASSWORD;
    if (!adminPassword || body.password !== adminPassword) return json(401, { error: "Wrong password" });

    const { product, stock, threshold, lead_time, backorder } = body;
    if (!STOCK_ITEMS.includes(product)) return json(400, { error: "Unknown product" });

    try {
      const saved = await setItem(product, { stock, threshold, lead_time, backorder });
      return json(200, { ok: true, product, ...saved });
    } catch (err) {
      console.error("setItem error:", err.message);
      return json(500, { error: err.message });
    }
  }

  return { statusCode: 405, body: "Method Not Allowed" };
}
