// Quotes Maria collected, on their way to and from Si POS (30 Dec 2026; table quote_requests, portal migration 089).
import { rest, supabase } from "./db.js";

const T = "quote_requests";
const now = () => new Date().toISOString();
const one = (id, more = "") => `${T}?id=eq.${encodeURIComponent(id)}${more}`;

/** Agreed by the customer, not made in Si POS yet. */
export const quotesForPos = (limit = 10) =>
  rest(`${T}?status=eq.waiting&order=agreed_at.asc&limit=${limit}&select=id,customer_name,company,vat_no,email,phone,address,suburb,city,province,postal_code,lines,shipping_cents,amount_cents,valid_days`);

async function savePdf(path, base64) {
  const bytes = Buffer.from(String(base64 || ""), "base64");
  if (bytes.subarray(0, 5).toString() !== "%PDF-") return null;
  const { url, key } = supabase();
  const res = await fetch(`${url}/storage/v1/object/quotes/${path}`, {
    method: "POST", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/pdf", "x-upsert": "true" }, body: bytes,
  });
  if (!res.ok) throw new Error(`Storage ${res.status} ${await res.text()}`);
  return path;
}
/** A PDF that can't be stored never holds the quote up: the pay link shows the same quote. */
const pdfOrNull = (path, base64) => savePdf(path, base64).catch((err) => { console.error("quote PDF not stored:", err.message); return null; });

/** Maria sends it. Best effort: her own check every 5 minutes picks up one this missed. */
export async function tellMaria(action, id) {
  try {
    const { url } = supabase();
    await fetch(`${url}/functions/v1/maria-whatsapp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, id }), signal: AbortSignal.timeout(5000) });
  } catch (err) {
    console.error("Maria not told (%s %s): %s", action, id, err.message);
  }
}

const safe = (s) => String(s || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 40);

export async function quoteMade({ id, number, url, pdf }) {
  const pdf_path = pdf ? await pdfOrNull(`${id}/${safe(number)}.pdf`, pdf) : null;
  const rows = await rest(one(id, "&status=eq.waiting"), {
    method: "PATCH", prefer: "return=representation",
    body: { status: "quoted", quote_number: String(number).slice(0, 40), pay_url: url, pdf_path, quoted_at: now(), updated_at: now(), problem: null },
  });
  if (rows?.length) await tellMaria("quote_ready", id);
  return !!rows?.length;
}
export async function quoteFailed({ id, problem }) {
  const rows = await rest(one(id, "&status=eq.waiting"), {
    method: "PATCH", prefer: "return=representation", body: { status: "failed", problem: String(problem || "").slice(0, 500), updated_at: now() },
  });
  if (rows?.length) await tellMaria("quote_failed", id);
}
/** The paid invoice for a quote. false: that quote wasn't one of Maria's, so there is no chat to send it to. */
export async function invoiceMade({ id, number, pdf }) {
  const known = await rest(one(id, "&select=id,invoice_number"));
  if (!known?.length) return false;
  if (!known[0].invoice_number) {
    const path = pdf ? await pdfOrNull(`${id}/${safe(number)}.pdf`, pdf) : null;
    await rest(one(id), { method: "PATCH", prefer: "return=minimal", body: { invoice_number: String(number).slice(0, 40), invoice_pdf_path: path, updated_at: now() } });
  }
  await tellMaria("invoice_ready", id);
  return true;
}
