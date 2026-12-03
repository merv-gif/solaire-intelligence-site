// Orders: the web-store record and the one "this order is paid" step.
//
// fulfil() is called from two places and runs exactly once per checkout:
//   1. yoco-webhook   — Yoco tells us the payment succeeded
//   2. order-status   — the thank-you page asks Yoco directly (backstop if the webhook fails)
// It marks the order paid, counts stock out, mails sales@ and mails the customer.

import crypto from "node:crypto";
import { cmd, pipeline, getJSON, setJSON } from "./kv.js";
import { markPaid, markPaidByEmail } from "./db.js";
import { paidEmail } from "./order-email.js";
import { decrement, unitsFor } from "./stock-store.js";

const ORDER_TTL = 60 * 60 * 24 * 365;   // keep a year
const CLAIM_TTL = 60 * 60 * 24 * 120;
const FROM  = "Solaire Intelligence <noreply@solaire-intelligence.co.za>";
const SALES = "sales@solairesa.co.za";

export function newRef() {
  const d = new Date();
  const ymd = d.toISOString().slice(2, 10).replace(/-/g, "");
  const rand = crypto.randomBytes(4).toString("hex").slice(0, 6).toUpperCase();
  return `SI-${ymd}-${rand}`;
}

/** Store a freshly started checkout. Never throws. */
export async function saveOrder(order) {
  try {
    await setJSON(`order:${order.ref}`, order, ORDER_TTL);
    await cmd("LPUSH", "orders", order.ref);
    await cmd("LTRIM", "orders", 0, 199);
    return true;
  } catch (err) {
    console.error("saveOrder failed (non-fatal):", err.message);
    return false;
  }
}

export const getOrder = (ref) => getJSON(`order:${ref}`);

export async function listOrders(n = 40) {
  const refs = (await cmd("LRANGE", "orders", 0, n - 1)) || [];
  const rows = await pipeline(refs.map((r) => ["GET", `order:${r}`]));
  return rows.filter(Boolean).map((s) => JSON.parse(s));
}

// Units for a paid order: the exact map recorded at checkout, else parsed from the item text
// ("SI Smart Pack (2 Shellys) ×1, SI Gateway ×1") for checkouts started before this shipped.
export function paidUnits(m) {
  try { if (m.units) return typeof m.units === "string" ? JSON.parse(m.units) : m.units; } catch { /* fall through */ }
  if (m.product) return unitsFor([{ product: m.product, qty: 1 }]);
  const lines = String(m.items || "").split(/,\s*/).filter(Boolean).map((part) => {
    const q = /×(\d+)\s*$/.exec(part);
    const product = part.replace(/\s*×\d+\s*$/, "").replace(/\s*\((?!\d+ Shelly)[^)]*\)\s*$/, "").trim();
    return { product, qty: q ? Number(q[1]) : 1 };
  });
  return unitsFor(lines);
}

const rands = (cents) => "R" + (cents / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const escHtml = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function salesHtml(o, { source, stockLine }) {
  const row = (label, value) =>
    `<tr><td style="padding:7px 0;color:#666;width:120px;vertical-align:top;">${label}</td>` +
    `<td style="padding:7px 0;font-weight:600;">${value || "—"}</td></tr>`;
  return `
    <div style="font-family:sans-serif;max-width:600px;color:#111;">
      <div style="background:#0a7d32;color:#fff;padding:14px 18px;border-radius:8px;font-size:18px;font-weight:700;">
        PAID — ${rands(o.amount)} · ${escHtml(o.ref || "")}
      </div>
      <p style="color:#666;font-size:13px;">Yoco confirmed this payment. The customer has been emailed. Ship it.</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px;margin-top:8px;">
        ${row("Items", escHtml(o.items))}
        ${row("Amount", rands(o.amount))}
        ${row("Name", escHtml(o.name))}
        ${row("Email", o.email ? `<a href="mailto:${escHtml(o.email)}">${escHtml(o.email)}</a>` : "")}
        ${row("Phone", escHtml(o.phone))}
        ${row("Address", [o.address, o.city, o.province, o.postal_code].filter(Boolean).map(escHtml).join("<br>"))}
        ${o.backorder ? row("Backorder", escHtml(o.backorder)) : ""}
        ${row("Stock now", escHtml(stockLine))}
        ${row("Payment ID", escHtml(o.paymentId))}
        ${row("Mode", o.mode === "live" ? "LIVE" : escHtml(o.mode || "—"))}
      </table>
      <p style="font-size:12px;color:#999;margin-top:22px;">Confirmed via ${source} · solaire-intelligence.co.za/admin</p>
    </div>`;
}

async function send(apiKey, msg) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM, ...msg }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}

/**
 * The single "paid" step. Idempotent per checkout.
 * @param {object} a
 * @param {string} a.checkoutId  Yoco checkout id
 * @param {string} a.paymentId   Yoco payment id
 * @param {number} a.amount      cents actually paid
 * @param {object} a.metadata    checkout metadata (ref, items, units, name, email …)
 * @param {string} a.mode        live | test
 * @param {"webhook"|"thank-you page"} a.source
 * @returns {{ ok: boolean, already?: boolean, order?: object }}
 */
export async function fulfil({ checkoutId, paymentId, amount, metadata = {}, mode, source }) {
  const claimId = checkoutId || paymentId;
  if (!claimId) return { ok: false };

  // Claim it. Only the first caller goes on; the other path finds it done.
  try {
    const got = await cmd("SET", `fulfilled:${claimId}`, new Date().toISOString(), "NX", "EX", CLAIM_TTL);
    if (got !== "OK") return { ok: true, already: true };
  } catch (err) {
    // Store down: the webhook still mails (a rare double beats a silent miss); the page poll doesn't.
    console.error("fulfil claim failed:", err.message);
    if (source !== "webhook") return { ok: false };
  }

  const ref = metadata.ref || null;
  let stored = null;
  try { stored = ref ? await getOrder(ref) : null; } catch { /* metadata is enough */ }

  const o = {
    ...(stored || {}),
    ref: ref || stored?.ref || null,
    checkoutId: checkoutId || stored?.checkoutId || null,
    items: metadata.items || stored?.items ||
      [metadata.product, metadata.variant && `(${metadata.variant})`].filter(Boolean).join(" ") || "—",
    units: metadata.units || stored?.units,
    backorder: metadata.backorder ?? stored?.backorder ?? "",
    name: metadata.name || stored?.name, email: metadata.email || stored?.email,
    phone: metadata.phone || stored?.phone, address: metadata.address || stored?.address,
    city: metadata.city || stored?.city, province: metadata.province || stored?.province,
    postal_code: metadata.postal_code || stored?.postal_code,
    amount: amount ?? stored?.amount ?? 0,
    paymentId, mode, status: "paid", paidAt: new Date().toISOString(), confirmedBy: source,
  };

  // 1. Record it (Upstash order + Supabase row). Neither blocks the mails.
  if (o.ref) await setJSON(`order:${o.ref}`, o, ORDER_TTL).catch((e) => console.error("order save:", e.message));
  const marked = o.checkoutId
    ? await markPaid({ checkoutId: o.checkoutId, paymentId })
    : await markPaidByEmail({ email: o.email, paymentId });
  if (!marked) console.warn("Payment %s not matched in web_checkouts (Supabase)", paymentId);

  // 2. Count stock out.
  let stockLine = "";
  try {
    const after = await decrement(paidUnits({ ...metadata, units: o.units, items: o.items }));
    stockLine = Object.entries(after).map(([k, v]) => `${k}: ${v.stock} left`).join(" · ") || "—";
  } catch (err) {
    console.error("Stock decrement failed for payment %s:", paymentId, err.message);
    stockLine = "stock NOT updated — check admin";
  }

  // 3. Mail sales@ and the customer, separately so one failure can't hide the other.
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error("RESEND_API_KEY not set — payment %s confirmed but no mail sent", paymentId);
    return { ok: true, order: o };
  }
  try {
    await send(apiKey, {
      to: [SALES], reply_to: o.email || undefined,
      subject: `PAID ${rands(o.amount)} — ${o.items} — ${o.name || "unknown"}`,
      html: salesHtml(o, { source, stockLine }),
    });
  } catch (err) { console.error("Sales paid mail failed:", err.message); }

  if (o.email) {
    try {
      const { subject, html } = paidEmail({
        name: o.name, items: o.items, total: rands(o.amount), backorder: o.backorder, ref: o.ref,
      });
      await send(apiKey, { to: [o.email], reply_to: SALES, subject, html });
    } catch (err) { console.error("Customer confirmation mail failed:", err.message); }
  }

  return { ok: true, order: o };
}
