import { recordCheckout, resumeUrlFor } from "./lib/db.js";
import { PRICES, tradePriceOf } from "./lib/prices.js";
import { deliveryAtCheckout } from "./lib/delivery.js";
import { installerFromToken } from "./lib/trade.js";

export async function handler(event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  // `netlify dev` posts to the production origin, so a local test would mail a real
  // order notification and write a real checkout row. Keep test runs out of both.
  const IS_LOCAL = process.env.NETLIFY_DEV === 'true';

  if (!process.env.YOCO_SECRET_KEY) {
    // Without this we'd send "Bearer undefined" and get an opaque 403 back from Yoco.
    console.error('YOCO_SECRET_KEY not set — run `netlify link` so dev pulls the site env, or set it in Netlify.');
    return { statusCode: 500, body: JSON.stringify({ error: 'Payments are not configured. Please email sales@solairesa.co.za.' }) };
  }

  let body;
  try {
    body = JSON.parse(event.body);
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON' }) };
  }

  // Prices and delivery rules live in lib/prices.js (shared with prices.js); lib/delivery.js works delivery out.
  const { name, email, phone, city, province, postal_code } = body;
  // The suburb goes after the street: that's where SI POS looks for it when the courier is booked.
  const suburb = typeof body.suburb === 'string' ? body.suburb.trim() : '';
  const street = typeof body.address === 'string' ? body.address.trim() : body.address;
  const address = suburb && !String(street).toLowerCase().endsWith(suburb.toLowerCase()) ? `${street}, ${suburb}` : body.address;
  // Retail opt-in (18 Dec 2026): only a real tick counts; the time is kept as the record.
  const consent = body.marketing_consent === true
    ? { marketing_consent: true, marketing_consent_at: new Date().toISOString() }
    : { marketing_consent: false };

  // ─── Cart path: items array ──────────────────────────────────────────────
  if (body.items && Array.isArray(body.items)) {
    const items = body.items;

    // Validate and calculate total
    for (const item of items) {
      if (!PRICES[item.product]) {
        return { statusCode: 400, body: JSON.stringify({ error: `Unknown product: ${item.product}` }) };
      }
      if (!Number.isInteger(item.qty) || item.qty < 1) {
        return { statusCode: 400, body: JSON.stringify({ error: `Invalid qty for ${item.product}` }) };
      }
    }
    // Trade desk (18 Dec 2026): an approved installer signed in with their SI app login pays trade.
    // A trade cart whose sign-in has lapsed is refused, never quietly charged retail.
    let trade = null;
    if (body.tradeToken) {
      trade = await installerFromToken(body.tradeToken).catch(() => null);
      if (!trade || trade.notInstaller) {
        return { statusCode: 401, body: JSON.stringify({ error: 'Your trade sign-in has expired. Sign in again on the shop page, then check out.' }) };
      }
    }
    const priceOf = (p) => (trade ? tradePriceOf(p) : PRICES[p]);
    const delivery = await deliveryAtCheckout(items, body);
    if (delivery.refuse) return { statusCode: 409, body: JSON.stringify(delivery.refuse) };
    const SHIPPING = delivery.charge;
    const amount = items.reduce((s, i) => s + priceOf(i.product) * i.qty, 0) + SHIPPING;
    // The cart as SI POS needs it to raise the invoice (18 Dec 2026): one line per product, price incl VAT.
    const lines = items.map((i) => ({ product: i.product, variant: i.variant || '', qty: i.qty, unitCents: priceOf(i.product) }));
    const itemSummary = items.map(i => {
      const variantStr = i.variant ? ` (${i.variant})` : '';
      return `${i.product}${variantStr} ×${i.qty}`;
    }).join(', ');
    // What SI POS and the order mails show. Kept apart from itemSummary, which stock counting reads.
    const orderLabel = trade ? `${itemSummary} — TRADE: ${trade.company || trade.name || trade.email}` : itemSummary;

    const origin = 'https://solaire-intelligence.co.za';

    // Submit to Netlify Forms (non-fatal)
    try {
      if (IS_LOCAL) throw new Error('local run — order mail skipped');
      await fetch(`${origin}/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          'form-name': 'si-cart-order',
          status: 'CHECKOUT STARTED — payment NOT confirmed. A paid order arrives separately from the Yoco webhook.',
          items: orderLabel,
          total: `R${(amount / 100).toFixed(2)}`,
          ...(delivery.cost != null ? { delivery_cost: `Charged R${(SHIPPING / 100).toFixed(0)}, The Courier Guy quoted R${(delivery.cost / 100).toFixed(0)}` } : {}),
          name, email, phone, address, city, province, postal_code,
        }).toString(),
      });
    } catch (formErr) {
      console.warn('Netlify Forms submission failed (non-fatal):', formErr.message);
    }

    try {
      const response = await fetch('https://payments.yoco.com/api/checkouts', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.YOCO_SECRET_KEY}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `${Date.now()}-${email}`,
        },
        body: JSON.stringify({
          amount,
          currency: 'ZAR',
          successUrl: `${origin}/thank-you?v=${amount}`,
          cancelUrl:  `${origin}/cart`,
          // lines/shipping ride along so the webhook can still file the order if the checkout row below never saved.
          metadata: { items: itemSummary, name, email, phone, address, city, province, postal_code,
                      ...(trade ? { trade: trade.company || trade.email } : {}),
                      lines: JSON.stringify(lines), shipping: String(SHIPPING) },
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        console.error('Yoco error:', data);
        return { statusCode: response.status, body: JSON.stringify({ error: data.message || 'Yoco error' }) };
      }

      // Order record + the basis for the unpaid-cart nudge. Never blocks the customer.
      if (!IS_LOCAL) await recordCheckout({
        checkout_id: data.id, items: orderLabel, amount_cents: amount,
        customer_name: name, email, phone, address, city, province, postal_code,
        resume_url: resumeUrlFor(itemSummary), lines, shipping_cents: SHIPPING, ...consent,
      });

      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ redirectUrl: data.redirectUrl }),
      };
    } catch (err) {
      console.error('Function error:', err);
      return { statusCode: 500, body: JSON.stringify({ error: 'Server error' }) };
    }
  }

  // ─── Single-product path (product pages buy-direct) ──────────────────────
  const { product, variant } = body;
  const productPrice = PRICES[product];
  if (!productPrice) {
    return { statusCode: 400, body: JSON.stringify({ error: 'Unknown product' }) };
  }
  const delivery = await deliveryAtCheckout([{ product, qty: 1 }], body);
  if (delivery.refuse) return { statusCode: 409, body: JSON.stringify(delivery.refuse) };
  const shipping = delivery.charge;
  const amount = productPrice + shipping;
  const lines = [{ product, variant: variant || '', qty: 1, unitCents: productPrice }];

  const origin = 'https://solaire-intelligence.co.za';
  const formName =
    product === 'SI Gateway' ? 'si-gateway-order' :
    product === 'SI Switch'  ? 'si-switch-order'  :
    product === 'SI Water'   ? 'si-water-order'   : 'si-pool-order';

  // Submit to Netlify Forms (non-fatal)
  try {
    if (IS_LOCAL) throw new Error('local run — order mail skipped');
    await fetch(`${origin}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        'form-name': formName,
        status: 'CHECKOUT STARTED — payment NOT confirmed. A paid order arrives separately from the Yoco webhook.',
        product, variant: variant || '', name, email, phone, address, city, province, postal_code,
      }).toString(),
    });
  } catch (formErr) {
    console.warn('Netlify Forms submission failed (non-fatal):', formErr.message);
  }

  try {
    const response = await fetch('https://payments.yoco.com/api/checkouts', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.YOCO_SECRET_KEY}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `${Date.now()}-${email}`,
      },
      body: JSON.stringify({
        amount,
        currency: 'ZAR',
        successUrl: `${origin}/thank-you?v=${amount}`,
        cancelUrl: {
          'SI Gateway': `${origin}/si-gateway#buy`,
          'SI Switch':  `${origin}/si-switch#buy`,
          'SI Water':   `${origin}/si-water#buy`,
          'SI Pool':    `${origin}/si-pool#buy`,
        }[product] || `${origin}/`,
        metadata: { product, variant: variant || '', name, email, phone, address, city, province, postal_code,
                    lines: JSON.stringify(lines), shipping: String(shipping) },
      }),
    });

    const data = await response.json();
    if (!response.ok) {
      console.error('Yoco error:', data);
      return { statusCode: response.status, body: JSON.stringify({ error: data.message || 'Yoco error' }) };
    }

    const itemSummary = `${product}${variant ? ` (${variant})` : ''} ×1`;
    if (!IS_LOCAL) await recordCheckout({
      checkout_id: data.id, items: itemSummary, amount_cents: amount,
      customer_name: name, email, phone, address, city, province, postal_code,
      resume_url: resumeUrlFor(product), lines, shipping_cents: shipping, ...consent,
    });

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ redirectUrl: data.redirectUrl }),
    };
  } catch (err) {
    console.error('Function error:', err);
    return { statusCode: 500, body: JSON.stringify({ error: 'Server error' }) };
  }
}
