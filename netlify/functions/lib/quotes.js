// Quotes from Si POS that a customer can pay online (30 Dec 2026). Shared by pos-orders.js and pay-quote.js.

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

/** open, paid, closed or expired. South Africa is UTC+2 all year; a quote can be paid through its last day. */
export function quoteState(row, now = Date.now()) {
  if (row.status !== "open") return row.status;
  const today = new Date(now + 2 * 3600_000).toISOString().slice(0, 10);
  return row.valid_until && row.valid_until < today ? "expired" : "open";
}

/** "SI Gateway ×2, Installation ×1": the shape stock counting reads (lib/stock-kv.js), so no commas inside a name. */
export const itemsText = (lines) => lines.map((l) => `${l.product.replace(/,\s*/g, " ")} ×${l.qty}`).join(", ").slice(0, 450);
