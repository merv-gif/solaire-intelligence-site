// Delivery for the cart (21 Dec 2026).
//   GET   → { on, free, until }               is delivery calculated, and is the free special running
//   POST  { items:[{product,qty}], address, suburb, city, province, postal_code } → { charge, cost, free, token }
// The address goes to The Courier Guy for a price and isn't kept.
import { addressFrom, deliveryState, forCart, untilText, workOutDelivery } from "./lib/delivery.js";
import { PRICES } from "./lib/prices.js";

const json = (statusCode, body, cache = "no-store") => ({
  statusCode, headers: { "Content-Type": "application/json", "Cache-Control": cache }, body: JSON.stringify(body),
});

export async function handler(event) {
  const state = deliveryState();
  if (event.httpMethod === "GET") return json(200, { on: state.on, free: state.free, until: untilText(state.until) }, "public, max-age=300");
  if (event.httpMethod !== "POST") return { statusCode: 405, body: "Method Not Allowed" };
  if (!state.on) return json(409, { error: "Delivery isn't calculated yet." });
  let b;
  try { b = JSON.parse(event.body || ""); } catch { return json(400, { error: "Invalid JSON" }); }
  const items = Array.isArray(b?.items) ? b.items : [];
  if (!items.length || items.length > 40 || items.some((i) => !Object.hasOwn(PRICES, i?.product) || !Number.isInteger(i.qty) || i.qty < 1)) {
    return json(400, { error: "There is something in the cart we can't price delivery for." });
  }
  const to = addressFrom(b);
  if (!to) return json(400, { error: "Fill in your street, city, province and 4-digit postal code." });
  return json(200, forCart(items, to, await workOutDelivery(items, to)));
}
