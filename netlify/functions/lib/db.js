// Thin PostgREST client for the solaire-portal Supabase project.
// No @supabase/supabase-js dependency — the site ships with zero deps and stays that way.
//
// Env vars required:
//   SUPABASE_URL                 https://zgwwgtkfqmsqklqnujms.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY    service role — web_checkouts has RLS on with no policies
//
// The service-role key bypasses RLS. It must never reach the browser; these helpers are
// only ever called from inside a Netlify function.

const TABLE = "web_checkouts";

function config() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return { url: url.replace(/\/$/, ""), key };
}

/** For the other functions here. Throws when it isn't set up. */
export function supabase() {
  const c = config();
  if (!c) throw new Error("Supabase env vars not set");
  return c;
}

export async function rest(path, { method = "GET", body, prefer } = {}) {
  const c = config();
  if (!c) throw new Error("Supabase env vars not set");

  const res = await fetch(`${c.url}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: c.key,
      Authorization: `Bearer ${c.key}`,
      "Content-Type": "application/json",
      ...(prefer ? { Prefer: prefer } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  const text = await res.text();
  if (!res.ok) throw new Error(`Supabase ${method} ${path} → ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

/** Record a checkout the moment Yoco hands back a redirect URL. Never throws. */
export async function recordCheckout(row) {
  try {
    await rest(TABLE, { method: "POST", body: row, prefer: "return=minimal" });
    return true;
  } catch (err) {
    console.error("recordCheckout failed (non-fatal):", err.message);
    return false;
  }
}

/**
 * Flip a checkout to paid. Returns "paid" if this call flipped it, "already" if it was
 * paid before (a Yoco retry), "missing" if no row matches, "error" if the DB failed.
 * Matches on the Yoco checkout id, else the most recent unpaid checkout for the email.
 */
export async function markPaid({ checkoutId, email, paymentId, live = true }) {
  // pos_status "waiting": SI POS collects it, raises the paid invoice and emails it (18 Dec 2026).
  // A Yoco test payment never goes into the books.
  const body = { status: "paid", payment_id: paymentId || null, paid_at: new Date().toISOString(), pos_status: live ? "waiting" : null };
  try {
    let filter;
    if (checkoutId) {
      filter = `checkout_id=eq.${encodeURIComponent(checkoutId)}`;
    } else if (email) {
      const rows = await rest(
        `${TABLE}?status=eq.started&email=eq.${encodeURIComponent(email)}&order=created_at.desc&limit=1&select=id`);
      if (!rows || !rows.length) return "missing";
      filter = `id=eq.${rows[0].id}`;
    } else {
      return "missing";
    }
    const flipped = await rest(`${TABLE}?${filter}&status=neq.paid`, {
      method: "PATCH", body, prefer: "return=representation" });
    if (flipped && flipped.length) return "paid";
    const exists = await rest(`${TABLE}?${filter}&select=id&limit=1`);
    return exists && exists.length ? "already" : "missing";
  } catch (err) {
    console.error("markPaid failed:", err.message);
    return "error";
  }
}

/**
 * A payment Yoco confirmed for a checkout we have no row for (the row failed to save when the
 * customer started paying). Filed from the payment's own metadata so SI POS still invoices it.
 * Returns "paid", or "error" when the DB refused it.
 */
export async function recordPaidOrder(row) {
  try {
    await rest(TABLE, {
      method: "POST",
      body: { ...row, status: "paid", paid_at: new Date().toISOString(), pos_status: "waiting" },
      prefer: "return=minimal",
    });
    return "paid";
  } catch (err) {
    console.error("recordPaidOrder failed:", err.message);
    return "error";
  }
}

/** Paid orders SI POS hasn't collected yet, oldest first. */
export async function ordersForPos(limit = 20) {
  const q = [
    "status=eq.paid",
    "pos_status=eq.waiting",
    "order=paid_at.asc",
    `limit=${limit}`,
    "select=id,checkout_id,payment_id,items,lines,shipping_cents,amount_cents,currency,customer_name,email,phone,address,city,province,postal_code,paid_at,quote_uuid,quote_number",
  ].join("&");
  return (await rest(`${TABLE}?${q}`)) || [];
}

// ── quotes that can be paid online (30 Dec 2026) ───────────────────────────
const QUOTES = "web_quotes";

/** Si POS files (or files again) a quote. Returns the row with its token, or null when it was already paid. */
export async function fileQuote(quote, token) {
  const id = encodeURIComponent(quote.quote_uuid);
  const row = { ...quote, status: "open", updated_at: new Date().toISOString() };
  // A quote filed before keeps its link, unless it was paid. It keeps the customer's address too: Si POS may not have one.
  const { address, city, province, postal_code, ...rest_ } = row;
  const again = await rest(`${QUOTES}?quote_uuid=eq.${id}&status=neq.paid`, { method: "PATCH", body: address ? row : rest_, prefer: "return=representation" });
  if (again && again.length) return again[0];
  const known = await rest(`${QUOTES}?quote_uuid=eq.${id}&select=status`);
  if (known && known.length) return null;
  const made = await rest(QUOTES, { method: "POST", body: { ...row, token }, prefer: "return=representation" });
  return made[0];
}
/** The customer's address, from the pay page. Returns the row, or null when the quote isn't open any more. */
export async function saveQuoteAddress(uuid, a) {
  const id = encodeURIComponent(uuid), at = new Date().toISOString();
  const rows = await rest(`${QUOTES}?quote_uuid=eq.${id}&status=eq.open`, {
    method: "PATCH", body: { address: a.address, city: a.city, province: a.province, postal_code: a.postal_code, updated_at: at }, prefer: "return=representation" });
  if (!rows?.length) return null;
  // Maria's copy, so she doesn't ask for it again. A quote that isn't hers changes nothing here.
  await rest(`quote_requests?id=eq.${id}`, { method: "PATCH", prefer: "return=minimal",
    body: { address: a.street, suburb: a.suburb || null, city: a.city, province: a.province, postal_code: a.postal_code, updated_at: at } })
    .catch((err) => console.error("address not on Maria's copy:", err.message));
  return rows[0];
}
/** The addresses customers gave for these quotes (Si POS asks for paid ones it has none for). */
export async function quoteAddresses(uuids) {
  if (!uuids.length) return [];
  return (await rest(`${QUOTES}?quote_uuid=in.(${uuids.map(encodeURIComponent).join(",")})&select=quote_uuid,address,city,province,postal_code`)) || [];
}
/** Returns the rows this call closed: none when it was closed or paid before. */
export async function closeQuote(uuid) {
  return rest(`${QUOTES}?quote_uuid=eq.${encodeURIComponent(uuid)}&status=eq.open`, {
    method: "PATCH", body: { status: "closed", updated_at: new Date().toISOString() }, prefer: "return=representation" });
}
export async function quoteByToken(token) {
  const rows = await rest(`${QUOTES}?token=eq.${encodeURIComponent(token)}&select=*&limit=1`);
  return rows && rows.length ? rows[0] : null;
}
/** The money is in: the page stops taking payment. Never throws; Si POS checks for a second payment as well. */
export async function markQuotePaid(uuid) {
  try {
    await rest(`${QUOTES}?quote_uuid=eq.${encodeURIComponent(uuid)}`, {
      method: "PATCH", body: { status: "paid", updated_at: new Date().toISOString() }, prefer: "return=minimal" });
  } catch (err) {
    console.error("markQuotePaid failed:", err.message);
  }
}

/** SI POS has invoiced it. Safe to repeat: a second call changes nothing. */
export async function markCollected(id, invoice) {
  return rest(`${TABLE}?id=eq.${encodeURIComponent(id)}&pos_status=eq.waiting`, {
    method: "PATCH",
    body: { pos_status: "collected", pos_invoice: String(invoice || "").slice(0, 40), pos_collected_at: new Date().toISOString() },
    prefer: "return=minimal",
  });
}

/**
 * Checkouts still unpaid, old enough to nudge, never nudged before,
 * and recent enough to be worth nudging.
 */
export async function pendingReminders({ olderThanMinutes = 120, withinDays = 14, limit = 25 } = {}) {
  const cutoff = new Date(Date.now() - olderThanMinutes * 60_000).toISOString();
  const floor  = new Date(Date.now() - withinDays * 86_400_000).toISOString();
  const q = [
    "status=eq.started",
    "reminded_at=is.null",
    "email=not.is.null",
    `created_at=lt.${cutoff}`,
    `created_at=gt.${floor}`,
    "order=created_at.asc",
    `limit=${limit}`,
    "select=*",
  ].join("&");
  return (await rest(`${TABLE}?${q}`)) || [];
}

/** Stamp a row so it is never nudged twice. */
export async function markReminded(id) {
  return rest(`${TABLE}?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: { reminded_at: new Date().toISOString(), reminder_count: 1 },
    prefer: "return=minimal",
  });
}

/** Which page should "Complete your payment" send them back to. */
export function resumeUrlFor(items) {
  const site = "https://solaire-intelligence.co.za";
  if (/SI Smart Pack/i.test(items || "")) return `${site}/smart-pack#buy`;
  const hits = ["SI Gateway", "SI Switch", "SI Water", "SI Pool"].filter((p) =>
    new RegExp(p, "i").test(items || ""));
  if (hits.length !== 1) return `${site}/cart`;
  return `${site}/${hits[0].toLowerCase().replace(/\s+/g, "-")}#buy`;
}
