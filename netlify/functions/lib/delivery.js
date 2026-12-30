// What delivery costs on an order (21 Dec 2026). One place decides it, for the cart and for checkout.
//
//  - Off (no COURIER_GUY_KEY, or nothing measured yet): the flat rules in prices.js, as before.
//  - An order holding something that isn't measured yet: the flat rules too.
//  - On: The Courier Guy prices the parcel to the customer's address. No answer within a few seconds
//    means the flat rule is charged, so a courier problem never costs a sale.
//  - The free delivery special (gateway, Smart Packs) runs until FREE_DELIVERY_ENDS.
//  - The price the customer is shown comes with a signed token. Checkout charges what the token says,
//    so a price can't be edited in the browser and doesn't change between the cart and Yoco.
//
// Env (Netlify, never in this repo, which is public):
//   COURIER_GUY_KEY      API key from portal.thecourierguy.co.za (Integrations → API Keys)
//   COURIER_GUY_FROM     where they collect: {"street":"…","suburb":"…","city":"…","province":"Gauteng","code":"1724"}
//                        Left out: parcels are dropped at a Courier Guy counter.
//   COURIER_GUY_SANDBOX  "1" with a sandbox key, for testing
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import * as list from "./prices.js";

const TIMEOUT_MS = 6000;
const TOKEN_MS = 2 * 60 * 60 * 1000;
const MAX_BOXES = 20;
const clean = (v, max) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");

// ── the flat rules (moved here from create-checkout, unchanged) ─────────────
const { SHIPPING_BY_PRODUCT, DEFAULT_SHIPPING, RIDES_FREE, SMALL_PARCEL } = list;
export const flatOne = (p, province) => SMALL_PARCEL.has(p)
  ? (province === "Gauteng" ? 10000 : 15000)
  : (SHIPPING_BY_PRODUCT[p] ?? DEFAULT_SHIPPING);
/** Small things ride free with anything else; a mixed cart pays its highest single charge. */
export function flatFor(products, province) {
  const others = products.filter((p) => !RIDES_FREE.has(p));
  return (others.length ? others : products).reduce((m, p) => Math.max(m, flatOne(p, province)), 0);
}

// ── is it on, and is the special running ────────────────────────────────────
export function deliveryState({ env = process.env, now = Date.now(), boxes = list.BOXES, ends = list.FREE_DELIVERY_ENDS } = {}) {
  const on = !!env.COURIER_GUY_KEY && Object.keys(list.PRICES).some((p) => boxes[p]);
  const today = new Date(now + 2 * 3600_000).toISOString().slice(0, 10); // South Africa is UTC+2 all year
  // While it's off nothing changes, the special included.
  return { on, free: !on || today <= ends, until: ends };
}

// ── what goes in the van ────────────────────────────────────────────────────
/** One box per main product; small things go in the first box, or share one box when they are the whole order. */
export function parcelsFor(items, boxes = list.BOXES) {
  const small = items.filter((i) => RIDES_FREE.has(i.product));
  const out = items.filter((i) => !RIDES_FREE.has(i.product)).flatMap((i) => Array.from({ length: i.qty }, () => ({ ...boxes[i.product] })));
  if (out.length) {
    for (const i of small) out[0].kg += boxes[i.product].kg * i.qty;
  } else {
    out.push(small.reduce((a, i) => {
      const b = boxes[i.product];
      return { l: Math.max(a.l, b.l), w: Math.max(a.w, b.w), h: a.h + b.h * i.qty, kg: a.kg + b.kg * i.qty };
    }, { l: 0, w: 0, h: 0, kg: 0 }));
  }
  return out;
}

export function addressFrom(b) {
  const a = { street: clean(b.address, 200), suburb: clean(b.suburb, 80), city: clean(b.city, 80), province: clean(b.province, 40), code: clean(b.postal_code, 10) };
  return a.street && a.city && a.province && /^\d{4}$/.test(a.code) ? a : null;
}
const toTcg = (a, type, company = "") => ({
  type, company, street_address: a.street, local_area: a.suburb || "", city: a.city, zone: a.province, country: "ZA", code: a.code,
});

/** One call to The Courier Guy: the least a box to the door costs, in cents (whole rands, rounded up). Throws when there is none. */
async function courierPrice(parcels, to, env, fetchImpl) {
  const from = env.COURIER_GUY_FROM ? JSON.parse(env.COURIER_GUY_FROM) : null;
  const res = await fetchImpl(`${env.COURIER_GUY_SANDBOX === "1" ? "https://api.shiplogic.com" : "https://api.portal.thecourierguy.co.za"}/rates`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.COURIER_GUY_KEY}` },
    body: JSON.stringify({
      ...(from
        ? { collection_address: toTcg(from, "business", "Solaire Intelligence") }
        : { collection_pickup_point_id: "K0000", collection_pickup_point_provider: "tcg-locker" }),
      delivery_address: toTcg(to, "residential"),
      parcels: parcels.map((p) => ({ submitted_length_cm: p.l, submitted_width_cm: p.w, submitted_height_cm: p.h, submitted_weight_kg: Math.round(p.kg * 1000) / 1000 })),
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`The Courier Guy answered ${res.status}`);
  const rates = ((await res.json()).rates || [])
    .map((r) => ({ rand: r?.rate, name: `${r?.service_level?.name || ""} ${r?.service_level?.description || ""}` }))
    // Flyers are bags, not boxes. Same-day needs the parcel handed over that morning.
    .filter((r) => typeof r.rand === "number" && r.rand > 0 && !/flyer|same\s*-?day/i.test(r.name));
  if (!rates.length) throw new Error("The Courier Guy has no price for this address");
  return Math.ceil(Math.min(...rates.map((r) => r.rand)) - 1e-9) * 100;
}
/** At the counter it's one box per waybill, so each is priced on its own. */
async function priceOf(parcels, to, env, fetchImpl) {
  if (parcels.length > MAX_BOXES) throw new Error("Too many boxes to price");
  if (env.COURIER_GUY_FROM || parcels.length === 1) return courierPrice(parcels, to, env, fetchImpl);
  const kinds = new Map();
  for (const p of parcels) {
    const k = JSON.stringify(p);
    kinds.set(k, { p, n: (kinds.get(k)?.n || 0) + 1 });
  }
  return (await Promise.all([...kinds.values()].map(async ({ p, n }) => n * (await courierPrice([p], to, env, fetchImpl))))).reduce((a, b) => a + b, 0);
}

/**
 * What this order pays for delivery, and what it costs us.
 *   { charge, cost, free, source }   cents; cost is null when The Courier Guy didn't say
 * On a special, a cart that mixes free and paid products pays for the paid boxes only.
 */
export async function workOutDelivery(items, to, { env = process.env, now = Date.now(), boxes = list.BOXES, ends = list.FREE_DELIVERY_ENDS, fetchImpl = fetch } = {}) {
  const state = deliveryState({ env, now, boxes, ends });
  const products = items.map((i) => i.product);
  const flat = flatFor(products, to.province);
  const special = state.free && flat === 0;
  if (!state.on) return { charge: flat, cost: null, free: flat === 0, source: "flat" };
  if (products.some((p) => !boxes[p])) return { charge: special ? 0 : flat || DEFAULT_SHIPPING, cost: null, free: special, source: "flat" };
  const paid = state.free ? items.filter((i) => flatOne(i.product, to.province) !== 0) : items;
  const mixed = !special && paid.length !== items.length && paid.some((i) => !RIDES_FREE.has(i.product));
  try {
    const [cost, part] = await Promise.all([
      priceOf(parcelsFor(items, boxes), to, env, fetchImpl),
      mixed ? priceOf(parcelsFor(paid, boxes), to, env, fetchImpl) : null,
    ]);
    return { charge: special ? 0 : (part ?? cost), cost, free: special, source: "courier" };
  } catch (err) {
    console.error("[delivery] flat charge used:", err.message);
    // Once the special is over a gateway pays the ordinary flat charge here, never nothing.
    return { charge: special ? 0 : flat || DEFAULT_SHIPPING, cost: null, free: special, source: "flat" };
  }
}

// ── the signed price ────────────────────────────────────────────────────────
/** The same goods to the same address, however they were typed. */
function fingerprint(items, to) {
  const n = new Map();
  for (const i of items) n.set(i.product, (n.get(i.product) || 0) + i.qty);
  const goods = [...n].map(([p, q]) => `${q}x${p}`).sort().join("|");
  return createHash("sha256").update(`${goods}\n${[to.street, to.suburb, to.city, to.province, to.code].join("\n").toLowerCase()}`).digest("base64url");
}
const sign = (text, env) => createHmac("sha256", `si-delivery:${env.COURIER_GUY_KEY}`).update(text).digest("base64url");

export function makeToken(items, to, d, { env = process.env, now = Date.now() } = {}) {
  const body = Buffer.from(JSON.stringify({ charge: d.charge, cost: d.cost, free: d.free, source: d.source, exp: now + TOKEN_MS })).toString("base64url");
  return `${body}.${sign(`${body}.${fingerprint(items, to)}`, env)}`;
}
/** The delivery the customer was shown, or null if the token isn't ours, is old, or is for another order or address. */
export function readToken(token, items, to, { env = process.env, now = Date.now() } = {}) {
  if (typeof token !== "string" || token.length > 600) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const want = Buffer.from(sign(`${body}.${fingerprint(items, to)}`, env));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const d = JSON.parse(Buffer.from(body, "base64url").toString());
  return d.exp > now ? d : null;
}

/** What the cart gets: the price, and its token. */
export const forCart = (items, to, d, opts) => ({ charge: d.charge, cost: d.cost, free: d.free, token: makeToken(items, to, d, opts) });

/**
 * At checkout. { charge, cost } to charge, or { refuse } when the customer hasn't seen this price yet
 * (their page is old, or the address changed): never charge for delivery that wasn't on the screen.
 */
export async function deliveryAtCheckout(items, body, opts = {}) {
  const env = opts.env ?? process.env;
  const province = body.province;
  if (!deliveryState(opts).on) return { charge: flatFor(items.map((i) => i.product), province), cost: null };
  const to = addressFrom(body);
  if (!to) return { refuse: { error: "Fill in your street, city, province and 4-digit postal code so we can work out delivery." } };
  const seen = readToken(body.delivery_token, items, to, { env, now: opts.now });
  if (seen) return { charge: seen.charge, cost: seen.cost };
  const d = await workOutDelivery(items, to, opts);
  if (d.charge === 0 || d.charge === body.delivery_shown) return { charge: d.charge, cost: d.cost };
  return {
    refuse: {
      error: `Delivery to your address is R${(d.charge / 100).toFixed(0)}. ${body.delivery_shown === undefined ? "Refresh the page to see the new total." : "The total is updated. Press Continue to payment again."}`,
      delivery: forCart(items, to, d, { env, now: opts.now }),
    },
  };
}

/** "31 January" */
export const untilText = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-ZA", { day: "numeric", month: "long", timeZone: "UTC" });
