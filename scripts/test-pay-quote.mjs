// node --test scripts/test-pay-quote.mjs     (nothing here calls Yoco, the mailer, the stock store or the database)
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

const KEY = "k".repeat(40);
const SECRET = Buffer.from("webhook-test-secret").toString("base64");
Object.assign(process.env, { SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "s", POS_ORDERS_KEY: KEY, YOCO_SECRET_KEY: "y", YOCO_WEBHOOK_SECRET: `whsec_${SECRET}` });
delete process.env.RESEND_API_KEY;
Object.assign(process.env, { UPSTASH_REDIS_REST_URL: "https://kv.test", UPSTASH_REDIS_REST_TOKEN: "t" });

let db, yoco, saveCheckouts, stock, files, told;
const reset = () => { files = {}; told = []; stock = { "stock:SI Gateway": { stock: 10 } }; db = { web_quotes: [], web_checkouts: [], quote_requests: [] }; yoco = []; saveCheckouts = true; };
/** Enough of PostgREST for lib/db.js: eq/neq filters, insert, patch. */
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  const reply = (b, status = 200) => new Response(b === null ? null : JSON.stringify(b), { status });
  if (u.host === "payments.yoco.com") {
    yoco.push(JSON.parse(init.body));
    return reply({ id: `ch_${yoco.length}`, redirectUrl: `https://c.yoco.com/checkout/ch_${yoco.length}` });
  }
  if (u.host === "kv.test") {
    const [, op, key] = u.pathname.split("/").map(decodeURIComponent);
    if (op === "set") stock[key] = JSON.parse(init.body);
    return reply({ result: stock[key] ? JSON.stringify(stock[key]) : null });
  }
  assert.equal(u.host, "db.test", `unexpected call to ${url}`);
  if (u.pathname.startsWith("/storage/")) { files[u.pathname.split("/quotes/")[1]] = init.body; return reply({}); }
  if (u.pathname.startsWith("/functions/")) { told.push(JSON.parse(init.body)); return reply({}); }
  const table = u.pathname.split("/").pop();
  const match = (r) => [...u.searchParams].every(([k, v]) => {
    const some = /^in\.\((.*)\)$/.exec(v);
    if (some) return some[1].split(",").includes(String(r[k]));
    const m = /^(eq|neq)\.(.*)$/.exec(v);
    return !m || (m[1] === "eq") === (String(r[k]) === m[2]);
  });
  const rows = db[table].filter(match);
  if (init.method === "POST") {
    if (table === "web_checkouts" && !saveCheckouts) return reply({ message: "down" }, 500);
    const r = { id: crypto.randomUUID(), ...(table === "web_checkouts" ? { status: "started" } : {}), ...JSON.parse(init.body) };
    db[table].push(r);
    return reply([r]);
  }
  if (init.method === "PATCH") { rows.forEach((r) => Object.assign(r, JSON.parse(init.body))); return reply(rows); }
  return reply(rows);
};

const { handler: pos } = await import("../netlify/functions/pos-orders.js");
const { handler: pay } = await import("../netlify/functions/pay-quote.js");
const { handler: hook } = await import("../netlify/functions/yoco-webhook.js");
const { unitsInOrder } = await import("../netlify/functions/lib/stock-kv.js");
const { quoteState } = await import("../netlify/functions/lib/quotes.js");

const call = async (action, body = {}, key = KEY) => {
  const r = await pos({ httpMethod: "POST", headers: { "x-pos-key": key }, body: JSON.stringify({ action, ...body }) });
  return { status: r.statusCode, body: JSON.parse(r.body) };
};
const UUID = "0b5e1a3e-2222-4222-8333-000000000001";
const quote = (o = {}) => ({
  quote_uuid: UUID, number: "QT010692", amount_cents: 230000, valid_until: "2099-01-31",
  lines: [{ product: "SI Gateway", variant: "Deye <8kW>", qty: 1 }, { product: "Splitter, RJ45", variant: "", qty: 2 }],
  customer_name: "Anna O'Brien", email: "anna@example.co.za", phone: "0825551234", address: "12 Loerie Street", city: "Pretoria", province: "Gauteng", postal_code: "0181",
  eft: { bank: "Example Bank\nAccount 000", reference: "ANNA001" }, ...o,
});
const open = (url, httpMethod = "GET", form = null) => pay({ httpMethod, ...(form ? { body: Buffer.from(new URLSearchParams(form).toString()).toString("base64"), isBase64Encoded: true } : {}), path: "/.netlify/functions/pay-quote", queryStringParameters: { t: url.split("/pay/")[1] } });
const yocoSays = (metadata, amount, mode = "live") => {
  const body = JSON.stringify({ id: "evt", type: "payment.succeeded", payload: { id: "p_1", amount, currency: "ZAR", mode, metadata } });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto.createHmac("sha256", Buffer.from(SECRET, "base64")).update(`m1.${ts}.${body}`).digest("base64");
  return hook({ httpMethod: "POST", headers: { "webhook-id": "m1", "webhook-timestamp": ts, "webhook-signature": `v1,${sig}` }, body });
};

test("Si POS files a quote and keeps the same link when it asks again", async () => {
  reset();
  const a = await call("quote_link", { quote: quote() });
  assert.match(a.body.url, /^https:\/\/solaire-intelligence\.co\.za\/pay\/[\w-]{24}$/);
  await call("quote_close", { quote_uuid: UUID });
  assert.equal((await call("quote_link", { quote: quote() })).body.url, a.body.url);
  assert.equal(db.web_quotes.length, 1);
  assert.equal(db.web_quotes[0].status, "open");
  assert.equal((await call("quote_link", { quote: quote() }, "wrong")).status, 401);
  assert.equal((await call("quote_link", { quote: quote({ amount_cents: 0 }) })).status, 400);
});

test("opening the link shows the quote and starts no payment", async () => {
  reset();
  const { url } = (await call("quote_link", { quote: quote() })).body;
  const r = await open(url);
  assert.equal(r.statusCode, 200);
  assert.ok(r.body.includes("QT010692") && r.body.includes("R2 300.00") && r.body.includes("Si Gateway"));
  assert.ok(r.body.includes("Deye &lt;8kW&gt;") && r.body.includes("Anna O&#39;Brien"), "escaped");
  assert.ok(r.body.includes("Example Bank<br>Account 000") && r.body.includes("ANNA001") && r.body.includes("066 417 9672") && r.body.includes("sales@solairesa.co.za"), "EFT and proof of payment");
  assert.equal(yoco.length, 0);
  reset();
  const bare = (await call("quote_link", { quote: quote({ eft: null }) })).body.url;
  assert.ok(!(await open(bare)).body.includes("Or pay by EFT"));
});

test("paying: the quote's own total, back to Si POS with the quote named, and only once", async () => {
  reset();
  const { url } = (await call("quote_link", { quote: quote() })).body;
  const r = await open(url, "POST");
  assert.equal(r.statusCode, 303);
  assert.equal(r.headers.Location, "https://c.yoco.com/checkout/ch_1");
  assert.equal(yoco[0].amount, 230000);
  assert.ok(Object.values(yoco[0].metadata).every((v) => typeof v === "string"));
  assert.deepEqual(unitsInOrder(yoco[0].metadata), { "SI Gateway": 1 });
  assert.ok(db.web_checkouts[0].reminded_at, "no unpaid-cart email");
  await yocoSays({ ...yoco[0].metadata, checkoutId: "ch_1" }, 230000);
  const { orders } = (await call("pull")).body;
  assert.equal(orders.length, 1);
  assert.equal(orders[0].quote_uuid, UUID);
  assert.equal(orders[0].quote_number, "QT010692");
  assert.equal(orders[0].amount_cents, 230000);
  assert.match((await open(url)).body, /This quote is paid/);
  assert.match((await open(url, "POST")).body, /This quote is paid/);
  assert.equal(yoco.length, 1);
  assert.equal((await call("quote_link", { quote: quote() })).status, 409);
  await call("quote_close", { quote_uuid: UUID });
  assert.equal(db.web_quotes[0].status, "paid");
});

test("paid by EFT: the link closes and its units come off the stock shown, once", async () => {
  reset();
  const { url } = (await call("quote_link", { quote: quote({ lines: [{ product: "SI Gateway", qty: 2 }] }) })).body;
  await call("quote_close", { quote_uuid: UUID, paid_by_eft: true });
  await call("quote_close", { quote_uuid: UUID, paid_by_eft: true });
  assert.equal(stock["stock:SI Gateway"].stock, 8);
  assert.match((await open(url, "POST")).body, /This quote is closed/);
  reset();
  await call("quote_link", { quote: quote() });
  await call("quote_close", { quote_uuid: UUID });
  assert.equal(stock["stock:SI Gateway"].stock, 10);
});

test("a payment whose checkout row never saved still names the quote", async () => {
  reset();
  const { url } = (await call("quote_link", { quote: quote() })).body;
  saveCheckouts = false;
  await open(url, "POST");
  saveCheckouts = true;
  await yocoSays({ ...yoco[0].metadata, checkoutId: "ch_1" }, 230000);
  assert.equal((await call("pull")).body.orders[0].quote_uuid, UUID);
});

test("an ordinary order never touches the quote columns; a Yoco test payment never marks a quote paid", async () => {
  reset();
  await yocoSays({ items: "SI Gateway ×1", name: "Jan", email: "j@x.co.za", checkoutId: "ch_9" }, 185000);
  assert.ok(!("quote_uuid" in db.web_checkouts[0]));
  await call("quote_link", { quote: quote() });
  await yocoSays({ quoteUuid: UUID, checkoutId: "ch_8" }, 230000, "test");
  assert.equal(db.web_quotes[0].status, "open");
});

test("closed, run out or unknown: nothing to pay", async () => {
  reset();
  const { url } = (await call("quote_link", { quote: quote() })).body;
  await call("quote_close", { quote_uuid: UUID });
  assert.equal((await open(url, "POST")).statusCode, 410);
  Object.assign(db.web_quotes[0], { status: "open", valid_until: "2020-01-31" });
  assert.match((await open(url, "POST")).body, /has run out/);
  assert.equal((await open("https://x/pay/" + "a".repeat(24))).statusCode, 404);
  assert.equal((await open("https://x/pay/..")).statusCode, 404);
  assert.equal(yoco.length, 0);
  const row = { status: "open", valid_until: "2027-01-29" };
  assert.equal(quoteState(row, Date.parse("2027-01-29T21:59:00Z")), "open"); // 23:59 on the last day
  assert.equal(quoteState(row, Date.parse("2027-01-29T22:01:00Z")), "expired");
});

const { handler: price } = await import("../netlify/functions/quote-price.js");
const priced = async (b) => { const r = await price({ httpMethod: "POST", body: JSON.stringify(b) }); return { status: r.statusCode, ...JSON.parse(r.body) }; };
const addr = { address: "12 Loerie Street", suburb: "Lynnwood", city: "Pretoria", province: "Gauteng", postal_code: "0081" };

test("a quote is priced from the price list, whatever price is sent along", async () => {
  delete process.env.COURIER_GUY_KEY;
  const a = await priced({ items: [{ product: "SI Gateway", variant: "Deye 8kW", qty: 1, unitCents: 1 }, { product: "RJ45 Splitter", qty: 1 }], ...addr });
  assert.deepEqual([a.shipping_cents, a.amount_cents], [0, 210000]);
  const w = await priced({ items: [{ product: "SI Water", qty: 1 }], ...addr });
  assert.deepEqual([w.shipping_cents, w.amount_cents], [16000, 805900]);
  assert.equal((await priced({ items: [{ product: "toString", qty: 1 }], ...addr })).status, 400);
  assert.equal((await priced({ items: [{ product: "SI Gateway", qty: 1.5 }], ...addr })).status, 400);
  // No address yet: fine while delivery is free anywhere, not when its price depends on where it goes.
  assert.equal((await priced({ items: [{ product: "SI Gateway", qty: 1 }, { product: "RJ45 Splitter", qty: 1 }] })).amount_cents, 210000);
  const far = await priced({ items: [{ product: "SI Water", qty: 1 }] });
  assert.deepEqual([far.status, far.needs_address], [400, true]);
  assert.equal((await priced({ items: [{ product: "RJ45 Splitter", qty: 1 }], ...addr, postal_code: "" })).needs_address, true);
});

test("Maria's quote: out to Si POS, back with its PDF, and the paid invoice after it", async () => {
  reset();
  const pdf = Buffer.from("%PDF-1.7 x").toString("base64");
  db.quote_requests.push({ id: UUID, status: "waiting" }, { id: "0b5e1a3e-2222-4222-8333-000000000002", status: "draft" });
  assert.deepEqual((await call("pull")).body.quotes.map((q) => q.id), [UUID]);
  assert.equal((await call("maria_quote", { id: UUID, number: "QT1", url: "https://evil.test/pay/x", pdf })).status, 400);
  await call("maria_quote", { id: UUID, number: "QT1", url: "https://solaire-intelligence.co.za/pay/abc", pdf });
  await call("maria_quote", { id: UUID, number: "QT1", url: "https://solaire-intelligence.co.za/pay/abc", pdf });
  assert.equal(db.quote_requests[0].status, "quoted");
  assert.equal(db.quote_requests[0].pdf_path, `${UUID}/QT1.pdf`);
  assert.deepEqual(told, [{ action: "quote_ready", id: UUID }]);
  assert.deepEqual((await call("pull")).body.quotes, []);
  assert.deepEqual((await call("maria_invoice", { id: UUID, number: "INV1", pdf })).body, { maria: true });
  assert.equal(db.quote_requests[0].invoice_number, "INV1");
  assert.deepEqual((await call("maria_invoice", { id: "0b5e1a3e-2222-4222-8333-000000000009", number: "INV2", pdf })).body, { maria: false });
});

const nowhere = { address: "", city: "", province: "", postal_code: "" };
const form = { street: "12 Protea Road", suburb: "Fairland", city: "Johannesburg", province: "Gauteng", postal_code: "2195" };

test("no address on the quote: the page asks, and nothing is paid until it has one", async () => {
  reset();
  db.quote_requests.push({ id: UUID, status: "sent", address: "" });
  const { url } = (await call("quote_link", { quote: quote(nowhere) })).body;
  const shown = (await open(url)).body;
  assert.ok(shown.includes("Where should we deliver?") && shown.includes("Paying by EFT? Save the address"));
  assert.equal((await open(url, "POST", { do: "pay" })).statusCode, 422);
  const bad = await open(url, "POST", { ...form, do: "pay", street: '12 "Protea" <Road>', postal_code: "21" });
  assert.ok(bad.statusCode === 422 && bad.body.includes("4 digits") && bad.body.includes("12 &quot;Protea&quot; &lt;Road&gt;"), "keeps what was typed");
  assert.equal(yoco.length, 0);
  assert.equal((await open(url, "POST", { ...form, do: "pay" })).statusCode, 303);
  assert.deepEqual([yoco[0].metadata.address, yoco[0].metadata.postal_code, yoco[0].amount], ["12 Protea Road, Fairland", "2195", 230000]);
  assert.equal(db.web_checkouts[0].city, "Johannesburg");
  assert.deepEqual([db.quote_requests[0].address, db.quote_requests[0].suburb], ["12 Protea Road", "Fairland"], "Maria knows it too");
});

test("EFT: the address is saved without paying, Si POS can fetch it, and filing the quote again keeps it", async () => {
  reset();
  const { url } = (await call("quote_link", { quote: quote(nowhere) })).body;
  assert.deepEqual((await call("pull", { need_address: [UUID] })).body.addresses, []);
  const r = await open(url, "POST", { ...form, do: "save" });
  assert.ok(r.statusCode === 200 && r.body.includes("we have your address") && !r.body.includes("Where should we deliver?"));
  assert.equal(yoco.length, 0);
  await call("quote_link", { quote: quote(nowhere) });
  await call("quote_close", { quote_uuid: UUID, paid_by_eft: true });
  assert.deepEqual((await call("pull", { need_address: [UUID, "x", 5] })).body.addresses, [{ ...db.web_quotes[0] }].filter((a) => a.address === "12 Protea Road, Fairland"));
  assert.equal((await call("pull", { need_address: [UUID] })).body.addresses.length, 1);
  assert.deepEqual((await call("pull")).body.addresses, []);
});

test("an address can be changed while delivery is free, not once delivery was priced for it; a service needs none", async () => {
  reset();
  const { url } = (await call("quote_link", { quote: quote() })).body;
  assert.ok((await open(url)).body.includes("Change the address"));
  await open(url, "POST", { ...form, do: "save" });
  assert.equal(db.web_quotes[0].city, "Johannesburg");
  reset();
  const paid = (await call("quote_link", { quote: quote({ lines: [{ product: "SI Water", qty: 1 }, { product: "Delivery", qty: 1 }] }) })).body.url;
  assert.ok((await open(paid)).body.includes("Not right? WhatsApp us"));
  await open(paid, "POST", { ...form, do: "save" });
  assert.equal(db.web_quotes[0].city, "Pretoria");
  reset();
  const job = (await call("quote_link", { quote: quote({ ...nowhere, lines: [{ product: "Installation", qty: 1 }] }) })).body.url;
  assert.ok(!(await open(job)).body.includes("Where should we deliver?"));
  assert.equal((await open(job, "POST")).statusCode, 303);
});

test("an address given in the chat while the quote was being made reaches the pay page", async () => {
  reset();
  await call("quote_link", { quote: quote(nowhere) });
  db.quote_requests.push({ id: UUID, status: "waiting", address: "5 Loerie St", suburb: "Linden", city: "Johannesburg", province: "Gauteng", postal_code: "2195" });
  await call("maria_quote", { id: UUID, number: "QT1", url: "https://solaire-intelligence.co.za/pay/abc" });
  assert.equal(db.web_quotes[0].address, "5 Loerie St, Linden");
});

test("bought before: Maria's copy gets the address Si POS had; the number they write from goes along", async () => {
  reset();
  await call("quote_link", { quote: quote() });
  db.quote_requests.push({ id: UUID, status: "waiting", address: "", leads: { wa_id: "27821112222" } });
  const [q] = (await call("pull")).body.quotes;
  assert.deepEqual([q.wa, "leads" in q], ["27821112222", false]);
  await call("maria_quote", { id: UUID, number: "QT1", url: "https://solaire-intelligence.co.za/pay/abc" });
  assert.equal(db.quote_requests[0].address, "12 Loerie Street");
});
