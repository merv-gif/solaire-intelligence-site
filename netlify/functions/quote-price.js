// What an order comes to, delivered (30 Dec 2026). Maria reads this back before she sends a quote, and the quote is
// made at exactly these figures. Same price list and delivery rules as checkout; nothing is kept.
//   POST { items:[{product,variant,qty}], address, suburb, city, province, postal_code }
//     The address can be left out while delivery is free anywhere; otherwise { error, needs_address: true }.
//     → { lines:[{product,variant,qty,unitCents}], shipping_cents, amount_cents }
import { addressFrom, deliveryState, flatFor, workOutDelivery } from "./lib/delivery.js";
import { PRICES } from "./lib/prices.js";
import { PROVINCES } from "./lib/quotes.js";

const json = (statusCode, body) => ({ statusCode, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(body) });

export async function handler(event) {
  if (event.httpMethod !== "POST") return { statusCode: 405, body: "Method Not Allowed" };
  let b;
  try { b = JSON.parse(event.body || ""); } catch { return json(400, { error: "Invalid JSON" }); }
  const items = Array.isArray(b?.items) ? b.items : [];
  if (!items.length || items.length > 20) return json(400, { error: "Say what the quote is for." });
  for (const i of items) {
    if (!Object.hasOwn(PRICES, i?.product)) return json(400, { error: `Not on the price list: ${String(i?.product).slice(0, 80)}`, products: Object.keys(PRICES) });
    if (!Number.isInteger(i.qty) || i.qty < 1 || i.qty > 50) return json(400, { error: `The quantity for ${i.product} must be 1 to 50.` });
  }
  const lines = items.map((i) => ({ product: i.product, variant: String(i.variant ?? "").trim().slice(0, 80), qty: i.qty, unitCents: PRICES[i.product] }));
  const to = addressFrom(b);
  const products = lines.map((l) => l.product);
  const freeAnywhere = deliveryState().free && PROVINCES.every((p) => flatFor(products, p) === 0);
  if (!to && !freeAnywhere) return json(400, { error: "Delivery on this order depends on where it goes: it needs the street, city, province and 4-digit postal code.", needs_address: true });
  const shipping = !to ? 0 : deliveryState().on ? (await workOutDelivery(lines, to)).charge : flatFor(lines.map((l) => l.product), to.province);
  return json(200, { lines, shipping_cents: shipping, amount_cents: lines.reduce((s, l) => s + l.unitCents * l.qty, 0) + shipping });
}
