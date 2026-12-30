// /pay/<token>: a quote from Si POS, with a Pay button (30 Dec 2026).
//
// GET shows the quote. POST (the button) checks again that it is still open, starts a Yoco checkout for the quote's
// own total and sends the customer there. Opening the link never starts a payment, so WhatsApp's link preview
// can't either. The payment comes back through yoco-webhook.js, and Si POS turns the quote into the invoice.
//
// Where it goes is asked here, not before the quote (Merv, 30 Dec 2026: nobody should fill in an address to see a
// price). Paying by EFT, the same form saves it; left out, Maria asks in the chat once the money is in.
//
// Env: YOCO_SECRET_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
import { quoteByToken, recordCheckout, saveQuoteAddress } from "./lib/db.js";
import { canChangeAddress, hasAddress, itemsText, mustAskAddress, payUrl, PROVINCES, quoteState, readAddress, SITE } from "./lib/quotes.js";

const WHATSAPP = "27664179672";
const WHATSAPP_SHOWN = "066 417 9672";
const SALES = "sales@solairesa.co.za";
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const brand = (s) => String(s || "").replace(/\bSI (?=Gateway|Water|Pool|Smart Pack)/g, "Si ");
const rands = (c) => "R" + (c / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const longDate = (ymd) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

function page(statusCode, title, body, number = "") {
  const wa = `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(number ? `Hi, I have a question about quote ${number}` : "Hi, I have a question about my quote")}`;
  return {
    statusCode,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
    },
    body: `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(title)} | Solaire Intelligence</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#0b1220;color:#e6edf7;font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif}
main{max-width:520px;margin:0 auto;padding:28px 16px 40px}.top{display:flex;align-items:center;gap:10px;font-weight:700;font-size:18px;margin-bottom:22px}
.top img{width:36px;height:36px;object-fit:contain}.top span{color:#2fb5ff}.card{background:#111a2e;border:1px solid #1f2d51;border-radius:14px;padding:24px 20px}
h1{font-size:24px;line-height:1.25;margin:0 0 6px}p{margin:0 0 14px}.muted{color:#8ea1c2;font-size:15px}
ul{list-style:none;margin:18px 0 0;padding:0}li{display:flex;justify-content:space-between;gap:16px;padding:11px 0;border-top:1px solid #1f2d51}
li small{display:block;color:#8ea1c2;font-size:14px}.q{white-space:nowrap;color:#8ea1c2}
.total{display:flex;justify-content:space-between;align-items:baseline;border-top:1px solid #1f2d51;padding:16px 0 4px}.total b{font-size:26px}
button{width:100%;min-height:54px;margin:18px 0 10px;border:0;border-radius:10px;background:#2fb5ff;color:#06121f;font-family:inherit;font-size:18px;font-weight:700;cursor:pointer}
label{display:block;font-size:15px;color:#c3d0e6;margin:12px 0 5px}input,select{width:100%;min-height:48px;padding:10px 12px;border:1px solid #33466f;border-radius:9px;background:#0b1220;color:#e6edf7;font:inherit;font-size:16px}
input[aria-invalid],select[aria-invalid]{border-color:#ffb547}.two{display:grid;grid-template-columns:1fr 1fr;gap:0 12px}.where{margin-top:18px;border-top:1px solid #1f2d51;padding-top:16px}button.plain{background:none;border:1px solid #33466f;color:#e6edf7;font-size:16px;min-height:48px;margin:0 0 6px}
summary{color:#2fb5ff;cursor:pointer;padding:8px 0}.note{color:#ffb547;margin:12px 0 0}.good{color:#3ce0c3;margin:12px 0 0}
button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:3px solid #3ce0c3;outline-offset:3px}.eft{margin-top:22px;border-top:1px solid #1f2d51;padding-top:18px}h2{font-size:18px;margin:0 0 10px}.eft .bank{font-size:15px}dl{display:grid;grid-template-columns:auto 1fr;gap:4px 16px;margin:0 0 14px}dt{color:#8ea1c2}dd{margin:0;font-weight:700;overflow-wrap:anywhere}.to{margin:16px 0 0;font-size:15px}a{color:#2fb5ff}.help{margin-top:20px;text-align:center}
</style></head><body><main><div class="top"><img src="/assets/si-logo.png" alt="">Solaire <span>Intelligence</span></div>
<div class="card">${body}</div><p class="help muted">Questions? <a href="${esc(wa)}">WhatsApp us</a></p></main></body></html>`,
  };
}

const CLOSED = {
  paid: (q) => page(200, "Quote paid", `<h1>This quote is paid</h1><p>Thank you. We have your payment for quote ${esc(q.number)}${q.email ? ", and your invoice is on its way by email" : ""}.</p>`, q.number),
  expired: (q) => page(410, "Quote has run out", `<h1>This quote has run out</h1><p>Quote ${esc(q.number)} was valid until ${esc(longDate(q.valid_until))}. WhatsApp us and we'll send you a fresh one.</p>`, q.number),
  closed: (q) => page(410, "Quote closed", `<h1>This quote is closed</h1><p>Quote ${esc(q.number)} was changed or has already been invoiced. If you have a newer quote, use the link on that one.</p>`, q.number),
};

/** The other way to pay: EFT, with the reference and where the proof of payment goes. */
function eftPanel(q) {
  if (!q.eft?.bank || !q.eft?.reference) return "";
  const pop = `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(`Hi, here is my proof of payment for quote ${q.number}`)}`;
  const mail = `mailto:${SALES}?subject=${encodeURIComponent(`Proof of payment for quote ${q.number}`)}`;
  return `<section class="eft"><h2>Or pay by EFT</h2>
<p class="bank">${esc(q.eft.bank).replace(/\n/g, "<br>")}</p>
<dl><dt>Amount</dt><dd>${rands(q.amount_cents)}</dd><dt>Reference</dt><dd>${esc(q.eft.reference)}</dd></dl>
<p>Then send your proof of payment on <a href="${esc(pop)}">WhatsApp ${WHATSAPP_SHOWN}</a> or to <a href="${esc(mail)}">${SALES}</a>.</p>
<p class="muted">Your invoice follows once the payment shows in our account.</p></section>`;
}

/** The address form. `typed` keeps what they filled in when something was wrong. */
function addressFields(q, typed, wrong) {
  const v = typed || { street: q.address || "", suburb: "", city: q.city || "", province: q.province || "", postal_code: q.postal_code || "" };
  const box = (name, label, more) => `<div><label for="${name}">${label}</label><input id="${name}" name="${name}" value="${esc(v[name])}" ${more}${wrong === name ? ' aria-invalid="true" autofocus' : ""}></div>`;
  return `${box("street", "Street address", 'autocomplete="address-line1" maxlength="140" required placeholder="12 Protea Road, Unit 4"')}
${box("suburb", "Suburb", 'autocomplete="address-level3" maxlength="58"')}
<div class="two">${box("city", "City or town", 'autocomplete="address-level2" maxlength="80" required')}
${box("postal_code", "Postal code", 'autocomplete="postal-code" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" title="4 digits" required')}</div>
<label for="province">Province</label><select id="province" name="province" autocomplete="address-level1" required${wrong === "province" ? ' aria-invalid="true"' : ""}><option value="">Choose</option>${PROVINCES.map((p) => `<option${p === v.province ? " selected" : ""}>${p}</option>`).join("")}</select>`;
}

function showQuote(q, { problem = "", status = 200, typed = null, wrong = "", saved = false } = {}) {
  const lines = q.lines.map((l) => `<li><div>${esc(brand(l.product))}${l.variant ? `<small>${esc(l.variant)}</small>` : ""}</div><div class="q">× ${esc(l.qty)}</div></li>`).join("");
  const to = [q.address, q.city, [q.province, q.postal_code].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const ask = mustAskAddress(q), eft = eftPanel(q);
  const say = problem ? `<p role="alert" class="note">${esc(problem)}</p>` : "";
  const pay = `<button type="submit" name="do" value="pay">Pay ${rands(q.amount_cents)} by card</button>`;
  const after = `<p class="muted">You pay on Yoco's secure page.${q.email ? " Your invoice follows by email." : ""}</p>`;
  const middle = ask
    ? `<form method="post" class="where"><h2>Where should we deliver?</h2>${say}${addressFields(q, typed, wrong)}${pay}${after}
${eft ? `<button type="submit" name="do" value="save" class="plain">Paying by EFT? Save the address</button>` : ""}</form>`
    : `${wrong ? "" : say}${saved ? '<p role="status" class="good">Thank you, we have your address.</p>' : ""}
${to ? `<p class="to"><span class="muted">${canChangeAddress(q) ? "Deliver to:" : "Your address:"}</span> ${esc(to)}${canChangeAddress(q) ? "" : '<br><span class="muted">Not right? WhatsApp us before you pay.</span>'}</p>` : ""}
${canChangeAddress(q) ? `<details${wrong ? " open" : ""}><summary>Change the address</summary><form method="post">${wrong ? say : ""}${addressFields(q, typed, wrong)}<p></p><button type="submit" name="do" value="save" class="plain">Save the address</button></form></details>` : ""}
<form method="post">${pay}</form>${after}`;
  return page(status, `Quote ${q.number}`, `
<h1>Quote ${esc(q.number)}</h1><p class="muted">For ${esc(q.customer_name || "you")}${q.valid_until ? `. Valid until ${esc(longDate(q.valid_until))}` : ""}</p>
<ul>${lines}</ul><div class="total"><span>Total incl VAT</span><b>${rands(q.amount_cents)}</b></div>
${middle}${eft}`, q.number);
}

export async function handler(event) {
  const token = (event.queryStringParameters?.t || String(event.path || "").match(/\/pay\/([^/]+)/)?.[1] || "").trim();
  const missing = () => page(404, "Quote not found", "<h1>We can't find that quote</h1><p>Check that the whole link was copied, or WhatsApp us and we'll send it again.</p>");
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return missing();
  if (event.httpMethod !== "GET" && event.httpMethod !== "HEAD" && event.httpMethod !== "POST") return { statusCode: 405, body: "Method Not Allowed" };

  let q;
  try {
    q = await quoteByToken(token);
  } catch (err) {
    console.error("pay-quote: could not read the quote:", err.message);
    return page(503, "Try again", "<h1>We couldn't open your quote</h1><p>Nothing was charged. Please try again in a minute.</p>");
  }
  if (!q) return missing();
  const state = quoteState(q);
  if (state !== "open") return CLOSED[state](q);
  if (event.httpMethod !== "POST") return showQuote(q);

  const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString() : event.body || "";
  const form = Object.fromEntries(new URLSearchParams(raw.slice(0, 4000)));
  if (("street" in form || mustAskAddress(q)) && canChangeAddress(q)) {
    const a = readAddress(form);
    if (a.problem) return showQuote(q, { problem: a.problem, status: 422, typed: form, wrong: a.field });
    try {
      const row = await saveQuoteAddress(q.quote_uuid, a);
      if (!row) return CLOSED[(await quoteByToken(token))?.status === "paid" ? "paid" : "closed"](q);
      q = row;
    } catch (err) {
      console.error("pay-quote %s: address not saved: %s", q.number, err.message);
      return showQuote(q, { problem: "We couldn't save the address. Nothing was charged. Please try again.", status: 502, typed: form, wrong: "street" });
    }
  }
  if (form.do === "save") return showQuote(q, { saved: hasAddress(q) });

  const PROBLEM = "The payment page didn't open. Nothing was charged. Try again, or WhatsApp us.";
  if (!process.env.YOCO_SECRET_KEY) {
    console.error("pay-quote: YOCO_SECRET_KEY not set");
    return showQuote(q, { problem: PROBLEM, status: 502 });
  }
  const items = itemsText(q.lines);
  const who = { email: q.email || "", phone: q.phone || "", address: q.address || "", city: q.city || "", province: q.province || "", postal_code: q.postal_code || "" };
  try {
    const res = await fetch("https://payments.yoco.com/api/checkouts", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.YOCO_SECRET_KEY}`, "Content-Type": "application/json", "Idempotency-Key": `${q.quote_uuid}-${Date.now()}` },
      body: JSON.stringify({
        amount: q.amount_cents,
        currency: "ZAR",
        successUrl: `${SITE}/thank-you?v=${q.amount_cents}`,
        cancelUrl: payUrl(token),
        // Rides along so the webhook can file the payment even if the row below never saved.
        metadata: { items, name: q.customer_name || "", ...who, quoteUuid: q.quote_uuid, quoteNumber: q.number },
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.redirectUrl) throw new Error(`Yoco answered ${res.status}: ${data.message || data.description || ""}`);
    await recordCheckout({
      checkout_id: data.id, items, amount_cents: q.amount_cents, customer_name: q.customer_name, ...who,
      resume_url: payUrl(token), lines: q.lines, shipping_cents: 0, quote_uuid: q.quote_uuid, quote_number: q.number,
      // Si POS follows quotes up itself, so the unpaid-cart email never goes out for one.
      reminded_at: new Date().toISOString(),
    });
    return { statusCode: 303, headers: { Location: data.redirectUrl, "Cache-Control": "no-store" }, body: "" };
  } catch (err) {
    console.error("pay-quote %s: %s", q.number, err.message);
    return showQuote(q, { problem: PROBLEM, status: 502 });
  }
}
