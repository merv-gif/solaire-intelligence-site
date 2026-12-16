// Read-only published price list — what Maria (SI support) quotes from (16 Dec 2026).
// Same numbers checkout charges: both import lib/prices.js. GET only, no secrets.
import { PRICES, SHIPPING_BY_PRODUCT, DEFAULT_SHIPPING, RIDES_FREE, SMALL_PARCEL } from "./lib/prices.js";

const rand = (cents) => Math.round(cents) / 100;

export async function handler(event) {
  if (event.httpMethod !== "GET") return { statusCode: 405, body: "Method Not Allowed" };
  const products = Object.entries(PRICES).map(([name, cents]) => ({
    name,
    price_rand: rand(cents),
    delivery_rand: SMALL_PARCEL.has(name) ? null : rand(SHIPPING_BY_PRODUCT[name] ?? DEFAULT_SHIPPING),
  }));
  const body = {
    currency: "ZAR",
    incl_vat: true,
    source: "solaire-intelligence.co.za checkout price list",
    products,
    delivery_rules: [
      "A mixed order pays the single highest delivery charge, not the sum.",
      `Free delivery (R0) on: ${Object.entries(SHIPPING_BY_PRODUCT).filter(([, c]) => c === 0).map(([n]) => n).join(", ")}.`,
      `${[...RIDES_FREE].join(", ")} ride free with anything else in the order.`,
      `On their own, ${[...SMALL_PARCEL].join(", ")} ship by courier at R100 in Gauteng, R150 elsewhere.`,
    ],
  };
  return {
    statusCode: 200,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" },
    body: JSON.stringify(body),
  };
}
