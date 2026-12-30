// node --test scripts/test-delivery.mjs     (nothing here calls The Courier Guy, Yoco or the database)
import test from "node:test";
import assert from "node:assert/strict";
import { deliveryAtCheckout, deliveryState, flatFor, makeToken, parcelsFor, readToken, workOutDelivery } from "../netlify/functions/lib/delivery.js";
import { PRICES, BOXES } from "../netlify/functions/lib/prices.js";
import { reword } from "./delivery-wording.mjs";

const boxes = Object.fromEntries(Object.keys(PRICES).map((p) => [p, { l: 20, w: 15, h: 8, kg: 0.5 }]));
const env = { COURIER_GUY_KEY: "k".repeat(32), COURIER_GUY_FROM: '{"street":"1 Test Road","suburb":"Horison","city":"Roodepoort","province":"Gauteng","code":"1724"}' };
const during = Date.parse("2027-01-31T21:59:00Z"); // 23:59 on the last day
const after = Date.parse("2027-01-31T22:01:00Z");  // 00:01 the next day
const body = { address: "12 Loerie Street", suburb: "Lynnwood", city: "Pretoria", province: "Gauteng", postal_code: "0081" };
const to = { street: "12 Loerie Street", suburb: "Lynnwood", city: "Pretoria", province: "Gauteng", code: "0081" };
const cart = (...p) => p.map((x) => (Array.isArray(x) ? { product: x[0], qty: x[1] } : { product: x, qty: 1 }));

/** The Courier Guy, pretend: R60 a box plus R10 a kg; flyers and same-day are lower or higher, never picked. */
function courier() {
  const calls = [];
  const f = async (url, init) => {
    const b = JSON.parse(init.body);
    calls.push({ url, b, auth: init.headers.Authorization });
    const rate = b.parcels.reduce((s, p) => s + 60 + 10 * p.submitted_weight_kg, 0);
    const r = (rand, name) => ({ rate: rand, service_level: { name, description: "" } });
    return new Response(JSON.stringify({ rates: [r(10, "Local Overnight Flyer"), r(rate + 50, "Overnight"), r(rate + 0.25, "Economy"), r(20, "Local Same Day Economy")] }));
  };
  return { f, calls };
}
const down = async () => { throw new TypeError("fetch failed"); };
const opts = (o = {}) => ({ env, boxes, now: during, fetchImpl: courier().f, ...o });

test("off without a key, or with nothing measured: today's flat charges, special included, even in February", async () => {
  assert.equal(deliveryState({ env: {}, boxes, now: after }).on, false);
  assert.equal(deliveryState({ env, boxes: {}, now: after }).on, false);
  assert.equal(deliveryState({ env: {}, boxes, now: after }).free, true);
  const o = { env: {}, now: after, fetchImpl: down };
  assert.deepEqual(await deliveryAtCheckout(cart("SI Gateway"), body, o), { charge: 0, cost: null });
  assert.equal((await deliveryAtCheckout(cart("SI Water", "SI Gateway"), body, o)).charge, 16000);
  assert.equal((await deliveryAtCheckout(cart("Shelly 1PM Gen4"), body, o)).charge, 10000);
  assert.equal((await deliveryAtCheckout(cart("Shelly 1PM Gen4"), { ...body, province: "Limpopo" }, o)).charge, 15000);
  assert.equal((await deliveryAtCheckout(cart("Shelly 1PM Gen4", "SI Gateway"), body, o)).charge, 0);
});

test("the special ends at midnight, South African time", async () => {
  const d = await workOutDelivery(cart("SI Gateway"), to, opts());
  assert.deepEqual(d, { charge: 0, cost: 6600, free: true, source: "courier" }); // R65.25 → R66
  assert.deepEqual(await workOutDelivery(cart("SI Gateway"), to, opts({ now: after })), { charge: 6600, cost: 6600, free: false, source: "courier" });
});

test("a product not measured yet pays the flat charge, and never holds up the others", async () => {
  const some = { ...boxes, "SI Pool": null, "Shelly 1PM Gen4": null };
  const c = courier();
  const o = opts({ boxes: some, now: after, fetchImpl: c.f });
  assert.equal(deliveryState({ env, boxes: some, now: after }).on, true);
  assert.equal((await workOutDelivery(cart("SI Pool"), to, o)).charge, 16000);
  assert.equal((await workOutDelivery(cart("SI Pool", "SI Gateway"), to, o)).charge, 16000);
  assert.equal((await workOutDelivery(cart("Shelly 1PM Gen4"), to, o)).charge, 10000);
  assert.ok((await workOutDelivery(cart("SI Gateway", "Shelly 1PM Gen4"), to, o)).charge > 0); // never free by accident
  assert.equal(c.calls.length, 0);
  assert.equal((await workOutDelivery(cart("SI Gateway"), to, o)).charge, 6600);
});

test("a box is never priced as a flyer or same-day", async () => {
  assert.equal((await workOutDelivery(cart("SI Water"), to, opts())).charge, 6600);
});

test("on the special, a mixed cart pays for the paid boxes only; small things add only their weight", async () => {
  const d = await workOutDelivery(cart("SI Gateway", "SI Water"), to, opts());
  assert.deepEqual([d.charge, d.cost], [6600, 13100]);
  assert.equal((await workOutDelivery(cart("SI Gateway", "SI Water"), to, opts({ now: after }))).charge, 13100);
  const p = parcelsFor(cart("SI Gateway", ["Shelly 1PM Gen4", 2]), boxes);
  assert.deepEqual(p, [{ l: 20, w: 15, h: 8, kg: 1.5 }]);
  assert.deepEqual(parcelsFor(cart(["Shelly 1PM Gen4", 3]), boxes), [{ l: 20, w: 15, h: 24, kg: 1.5 }]);
  assert.equal(parcelsFor(cart(["SI Gateway", 3]), boxes).length, 3);
  assert.equal(boxes["SI Gateway"].kg, 0.5); // the list itself is untouched
});

test("dropped at the counter: one box per waybill, each priced", async () => {
  const c = courier();
  const e = { COURIER_GUY_KEY: env.COURIER_GUY_KEY, COURIER_GUY_SANDBOX: "1" };
  const d = await workOutDelivery(cart(["SI Water", 2]), to, opts({ env: e, fetchImpl: c.f }));
  assert.equal(d.charge, 13200);
  assert.equal(c.calls.length, 1); // two the same: asked once
  assert.equal(c.calls[0].url, "https://api.shiplogic.com/rates");
  assert.equal(c.calls[0].b.collection_pickup_point_id, "K0000");
});

test("the request: collected from us, delivered to them", async () => {
  const c = courier();
  await workOutDelivery(cart("SI Pool"), to, opts({ fetchImpl: c.f }));
  const { b, url, auth } = c.calls[0];
  assert.equal(url, "https://api.portal.thecourierguy.co.za/rates");
  assert.equal(auth, `Bearer ${env.COURIER_GUY_KEY}`);
  assert.equal(b.collection_address.code, "1724");
  assert.deepEqual([b.delivery_address.street_address, b.delivery_address.local_area, b.delivery_address.zone, b.delivery_address.code], ["12 Loerie Street", "Lynnwood", "Gauteng", "0081"]);
});

test("no answer, no price or nonsense: the flat charge, never a lost sale and never free by accident", async () => {
  const bad = [down, async () => new Response("no", { status: 500 }), async () => new Response('{"rates":null}'), async () => new Response("<html>"), async () => new Response('{"rates":[{"rate":0}]}')];
  for (const fetchImpl of bad) {
    assert.equal((await workOutDelivery(cart("SI Water"), to, opts({ fetchImpl }))).charge, 16000);
    assert.equal((await workOutDelivery(cart("SI Gateway"), to, opts({ fetchImpl }))).charge, 0);
    assert.equal((await workOutDelivery(cart("SI Gateway"), to, opts({ fetchImpl, now: after }))).charge, 16000);
    assert.equal((await workOutDelivery(cart("Shelly 1PM Gen4"), to, opts({ fetchImpl, now: after }))).charge, 10000);
  }
});

test("checkout charges what was shown, without asking again", async () => {
  const items = cart("SI Water");
  const o = opts({ fetchImpl: down });
  const token = makeToken(items, to, { charge: 9900, cost: 9900, free: false, source: "courier" }, o);
  assert.deepEqual(await deliveryAtCheckout(items, { ...body, delivery_token: token, delivery_shown: 9900 }, o), { charge: 9900, cost: 9900 });
  // however it was typed, but only for this order and this address, and for two hours
  assert.ok(readToken(token, items, { ...to, city: "PRETORIA" }, o));
  assert.equal(readToken(token, cart(["SI Water", 2]), to, o), null);
  assert.equal(readToken(token, items, { ...to, code: "0001" }, o), null);
  assert.equal(readToken(token, items, to, { env, now: during + 3 * 3600_000 }), null);
  assert.equal(readToken(token, items, to, { env: { COURIER_GUY_KEY: "other" }, now: during }), null);
  const forged = Buffer.from(JSON.stringify({ charge: 0, exp: during + 1e9 })).toString("base64url") + "." + token.split(".")[1];
  for (const t of [forged, "x", "a.b", "", null, 5, {}]) assert.equal(readToken(t, items, to, o), null);
});

test("a price they haven't seen is shown first, never charged", async () => {
  const items = cart("SI Gateway");
  const r = await deliveryAtCheckout(items, body, opts({ now: after })); // an old page that still said FREE
  assert.match(r.refuse.error, /R66.*Refresh the page/);
  const again = await deliveryAtCheckout(items, { ...body, delivery_shown: 0, delivery_token: "x" }, opts({ now: after }));
  assert.match(again.refuse.error, /Press Continue to payment again/);
  const t = again.refuse.delivery;
  assert.equal((await deliveryAtCheckout(items, { ...body, delivery_shown: t.charge, delivery_token: t.token }, opts({ now: after }))).charge, 6600);
  assert.ok((await deliveryAtCheckout(items, { ...body, postal_code: "81" }, opts())).refuse);
  assert.equal((await deliveryAtCheckout(items, body, opts())).charge, 0); // still on the special
});

test("the pages: nothing changes until the special is over, then no page still promises it", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  for (const f of readdirSync(".").filter((x) => x.endsWith(".html") && x !== "si-switch.html")) {
    const h = readFileSync(f, "utf8");
    assert.equal(reword(h, { on: false, free: true }), h);
    const out = reword(h, { on: true, free: false });
    if (f === "shop.html" || f === "cart.html") continue; // drawn in the browser: assets/delivery.js
    assert.doesNotMatch(out, /free delivery|free shipping|R160 shipping|R100 in Gauteng/i, f);
    for (const m of out.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(m[1]);
  }
});

test("every product for sale has a line in BOXES", () => assert.deepEqual(Object.keys(BOXES).sort(), Object.keys(PRICES).sort()));
