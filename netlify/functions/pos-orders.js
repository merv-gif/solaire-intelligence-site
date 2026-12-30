// SI POS collects paid website orders here (18 Dec 2026).
//
// SI POS sits behind a router, so it always calls out — once a minute — and nothing calls in.
// One shared key, sent as x-pos-key. POST { action, ... }:
//   ping                         → { ok: true }
//   pull                         → { orders: [...], quotes: [...] }  paid, not yet invoiced; and quotes Maria needs made
//          { need_address: [quote_uuid] } → also { addresses: [...] }  paid quotes with no address yet; those we have
//   ack  { id, invoice }         → { ok: true }       SI POS has raised the invoice (safe to repeat)
//   quote_link  { quote }        → { url }            a quote the customer can pay online (safe to repeat, same link)
//   maria_quote  { id, number, url, pdf }  → { ok: true }   Si POS made a quote Maria asked for (pdf: base64)
//   maria_quote_failed { id, problem }     → { ok: true }
//   maria_invoice { id, number, pdf }      → { maria }      the paid invoice; false when the quote wasn't hers
//   quote_close { quote_uuid }   → { ok: true }       it was invoiced, replaced, voided or has run out;
//                                                     paid_by_eft: true also takes its units off the stock shown here
//
// Env: POS_ORDERS_KEY (at least 32 characters), SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY

import crypto from "node:crypto";
import { ordersForPos, markCollected, fileQuote, closeQuote, quoteAddresses } from "./lib/db.js";
import { cleanQuote, hasAddress, itemsText, payUrl } from "./lib/quotes.js";
import { quotesForPos, quoteMade, quoteFailed, invoiceMade } from "./lib/maria-quotes.js";
import { decrementStock, unitsInOrder } from "./lib/stock-kv.js";

const UUID = /^[0-9a-f-]{36}$/i;
const json = (statusCode, body) => ({ statusCode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function keyMatches(given, expected) {
  const a = crypto.createHash("sha256").update(String(given || "")).digest();
  const b = crypto.createHash("sha256").update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

export async function handler(event) {
  if (event.httpMethod !== "POST") return json(405, { error: "METHOD", message: "POST only." });

  const expected = process.env.POS_ORDERS_KEY;
  if (!expected || expected.length < 32) {
    console.error("POS_ORDERS_KEY not set (or too short)");
    return json(503, { error: "NOT_SET_UP", message: "The website's POS key isn't set up yet." });
  }
  if (!keyMatches(event.headers["x-pos-key"], expected)) {
    return json(401, { error: "BAD_KEY", message: "The website didn't accept the key. Paste it again in Back office → Website orders." });
  }

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return json(400, { error: "INVALID", message: "Not JSON." });
  }

  try {
    if (body.action === "ping") return json(200, { ok: true });

    if (body.action === "pull") {
      const limit = Math.min(Math.max(Number(body.limit) || 20, 1), 50);
      // Maria's quotes ride along, and never hold a paid order up.
      const need = (Array.isArray(body.need_address) ? body.need_address : []).filter((u) => typeof u === "string" && UUID.test(u)).slice(0, 50);
      const [orders, quotes, addresses] = await Promise.all([
        ordersForPos(limit),
        quotesForPos().catch((err) => { console.error("quotes for POS:", err.message); return []; }),
        quoteAddresses(need).catch((err) => { console.error("addresses for POS:", err.message); return []; }),
      ]);
      return json(200, { orders, quotes: quotes || [], addresses: addresses.filter(hasAddress) });
    }

    if (body.action === "ack") {
      if (typeof body.id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.id)) return json(400, { error: "INVALID", message: "Which order?" });
      await markCollected(body.id, body.invoice);
      return json(200, { ok: true });
    }

    if (body.action === "quote_link") {
      const quote = cleanQuote(body.quote);
      if (!quote) return json(400, { error: "INVALID", message: "The website couldn't read that quote." });
      const row = await fileQuote(quote, crypto.randomBytes(18).toString("base64url"));
      if (!row) return json(409, { error: "PAID", message: "That quote was already paid online." });
      return json(200, { url: payUrl(row.token) });
    }

    if (body.action === "quote_close") {
      if (typeof body.quote_uuid !== "string" || !UUID.test(body.quote_uuid)) return json(400, { error: "INVALID", message: "Which quote?" });
      const closed = await closeQuote(body.quote_uuid);
      // Only the call that closed it, so a repeat never takes stock twice.
      if (body.paid_by_eft === true && closed && closed.length) {
        try {
          await decrementStock(unitsInOrder({ items: itemsText(closed[0].lines) }));
        } catch (err) {
          console.error("Stock not updated for %s (EFT): fix it in /admin. %s", closed[0].number, err.message);
        }
      }
      return json(200, { ok: true });
    }

    if (["maria_quote", "maria_quote_failed", "maria_invoice"].includes(body.action)) {
      if (typeof body.id !== "string" || !UUID.test(body.id)) return json(400, { error: "INVALID", message: "Which quote?" });
      if (body.action === "maria_quote_failed") {
        await quoteFailed(body);
        return json(200, { ok: true });
      }
      if (!body.number) return json(400, { error: "INVALID", message: "Which document?" });
      if (body.action === "maria_invoice") return json(200, { maria: await invoiceMade(body) });
      if (!String(body.url || "").startsWith(payUrl(""))) return json(400, { error: "INVALID", message: "That quote has no pay link." });
      await quoteMade(body);
      return json(200, { ok: true });
    }

    return json(400, { error: "INVALID", message: `Unknown action: ${body.action}` });
  } catch (err) {
    console.error("pos-orders %s failed:", body.action, err.message);
    return json(502, { error: "DB", message: "The website couldn't reach its order list. It will be tried again." });
  }
}
