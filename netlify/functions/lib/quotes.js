// Quotes from Si POS that a customer can pay online (30 Dec 2026). Shared by pos-orders.js and pay-quote.js.

import { PRICES } from "./prices.js";

export const SITE = "https://solaire-intelligence.co.za";
export const payUrl = (token) => `${SITE}/pay/${token}`;

const text = (v, max) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");

/** The quote as Si POS sends it, or null when it can't be read. The amount is Si POS's: nothing is priced here. */
export function cleanQuote(q) {
  if (!q || typeof q !== "object") return null;
  if (typeof q.quote_uuid !== "string" || !/^[0-9a-f-]{36}$/i.test(q.quote_uuid)) return null;
  if (!text(q.number, 40) || !Number.isInteger(q.amount_cents) || q.amount_cents <= 0) return null;
  if (q.valid_until != null && !/^\d{4}-\d{2}-\d{2}$/.test(q.valid_until)) return null;
  if (!Array.isArray(q.lines) || !q.lines.length || q.lines.length > 200) return null;
  const lines = q.lines.map((l) => ({ product: text(l?.product, 200), variant: text(l?.variant, 200), qty: Number(l?.qty) }));
  if (lines.some((l) => !l.product || !Number.isFinite(l.qty))) return null;
  // Bank details keep their line breaks.
  const bank = typeof q.eft?.bank === "string" ? q.eft.bank.split("\n").map((l) => text(l, 120)).filter(Boolean).slice(0, 10).join("\n") : "";
  const reference = text(q.eft?.reference, 40);
  return {
    quote_uuid: q.quote_uuid,
    number: text(q.number, 40),
    amount_cents: q.amount_cents,
    valid_until: q.valid_until ?? null,
    lines,
    eft: bank && reference ? { bank, reference } : null,
    customer_name: text(q.customer_name, 120),
    email: text(q.email, 200),
    phone: text(q.phone, 50),
    address: text(q.address, 200),
    city: text(q.city, 80),
    province: text(q.province, 40),
    postal_code: text(q.postal_code, 10),
  };
}

// ── where it goes (30 Dec 2026): a quote can be made without an address, and the pay page asks for it ───────
export const PROVINCES = ["Eastern Cape", "Free State", "Gauteng", "KwaZulu-Natal", "Limpopo", "Mpumalanga", "North West", "Northern Cape", "Western Cape"];
export const hasAddress = (q) => !!(q?.address && q.city && PROVINCES.includes(q.province) && /^\d{4}$/.test(q.postal_code || ""));
/** Something goes in a box: a product from the shop. An installation or a call-out doesn't. */
const shipped = (q) => q.lines.some((l) => Object.hasOwn(PRICES, l.product));
/** Delivery on its own line was priced for the address on the quote, so that address can't change on the page. */
const deliveryCharged = (q) => q.lines.some((l) => /^delivery$/i.test(l.product));
export const mustAskAddress = (q) => shipped(q) && !hasAddress(q);
export const canChangeAddress = (q) => shipped(q) && (!hasAddress(q) || !deliveryCharged(q));

/** The address form → { address, city, province, postal_code, street, suburb }, or { problem, field }. */
export function readAddress(b) {
  const a = { street: text(b.street, 140), suburb: text(b.suburb, 58), city: text(b.city, 80), province: text(b.province, 40), postal_code: text(b.postal_code, 10) };
  const no = (field, problem) => ({ field, problem });
  if (a.street.length < 4) return no("street", "Fill in the street address, with its number.");
  if (!a.city) return no("city", "Fill in the city or town.");
  if (!PROVINCES.includes(a.province)) return no("province", "Choose the province.");
  if (!/^\d{4}$/.test(a.postal_code)) return no("postal_code", "The postal code is 4 digits.");
  return { ...a, address: [a.street, a.suburb].filter(Boolean).join(", ") };
}

/** open, paid, closed or expired. South Africa is UTC+2 all year; a quote can be paid through its last day. */
export function quoteState(row, now = Date.now()) {
  if (row.status !== "open") return row.status;
  const today = new Date(now + 2 * 3600_000).toISOString().slice(0, 10);
  return row.valid_until && row.valid_until < today ? "expired" : "open";
}

/** "SI Gateway ×2, Installation ×1": the shape stock counting reads (lib/stock-kv.js), so no commas inside a name. */
export const itemsText = (lines) => lines.map((l) => `${l.product.replace(/,\s*/g, " ")} ×${l.qty}`).join(", ").slice(0, 450);
