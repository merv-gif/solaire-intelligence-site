// Stock levels, backed by Upstash Redis REST. Shared by the stock endpoint,
// checkout (refuses to oversell) and the payment webhook (counts units out).
//
// Env: UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN
//
// backorder: false -> at 0 the item is sold out and checkout refuses it.
// backorder: true  -> at 0 the item can still be ordered; it ships after lead_time.

export const STOCK_ITEMS = ["SI Gateway", "SI Water", "SI Pool", "Shelly 1PM Gen4", "Shelly Plus Add-on", "DS18B20 Temp Probe"];

export const DEFAULTS = {
  "SI Gateway":      { stock: 9, threshold: 3, lead_time: "Ships in 1–2 business days", backorder: false },
  "SI Water":        { stock: 3, threshold: 2, lead_time: "5–7 business days",          backorder: false },
  "SI Pool":         { stock: 3, threshold: 2, lead_time: "5–7 business days",          backorder: false },
  "Shelly 1PM Gen4": { stock: 0, threshold: 2, lead_time: "Ships in 7–10 business days", backorder: true },
  "Shelly Plus Add-on": { stock: 0, threshold: 2, lead_time: "Ships in 7–10 business days", backorder: true },
  "DS18B20 Temp Probe": { stock: 0, threshold: 2, lead_time: "Ships in 7–10 business days", backorder: true },
};

export function statusOf(item) {
  if (item.stock <= 0) return item.backorder ? "order" : "out";
  if (item.stock <= item.threshold) return "low";
  return "in";
}

function upstash() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}

async function kvGet(key) {
  const c = upstash();
  if (!c) return null;
  const res = await fetch(`${c.url}/get/${encodeURIComponent(key)}`, { headers: { Authorization: `Bearer ${c.token}` } });
  if (!res.ok) return null;
  const { result } = await res.json();
  return result ? JSON.parse(result) : null;
}

async function kvSet(key, value) {
  const c = upstash();
  if (!c) throw new Error("Upstash env vars not configured");
  const res = await fetch(`${c.url}/set/${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(JSON.stringify(value)),
  });
  if (!res.ok) throw new Error(`Upstash error ${res.status}: ${await res.text()}`);
  const { result } = await res.json();
  if (result !== "OK") throw new Error(`Upstash SET returned: ${result}`);
}

/** One item, stored value over defaults; backorder flag always present. */
export async function getItem(name) {
  let entry = { ...DEFAULTS[name] };
  try {
    const stored = await kvGet(`stock:${name}`);
    if (stored) entry = { ...entry, ...stored };
  } catch { /* defaults */ }
  return { ...entry, status: statusOf(entry) };
}

export async function getAll() {
  const out = {};
  for (const name of STOCK_ITEMS) out[name] = await getItem(name);
  return out;
}

export async function setItem(name, entry) {
  const clean = {
    stock: parseInt(entry.stock, 10) || 0,
    threshold: parseInt(entry.threshold, 10) || 0,
    lead_time: entry.lead_time || DEFAULTS[name].lead_time,
    backorder: entry.backorder === undefined ? DEFAULTS[name].backorder : !!entry.backorder,
  };
  await kvSet(`stock:${name}`, clean);
  return { ...clean, status: statusOf(clean) };
}

/**
 * Physical units a sellable product uses. A Smart Pack is one SI Gateway plus N Shellys.
 * Returns e.g. { "SI Gateway": 1, "Shelly 1PM Gen4": 2 } for one product (qty 1).
 */
export function unitsForProduct(product) {
  const pack = /^SI Smart Pack \((\d+) Shelly/.exec(product || "");
  if (pack) return { "SI Gateway": 1, "Shelly 1PM Gen4": Number(pack[1]) };
  if (product === "Shelly Temp Add-on") return { "Shelly Plus Add-on": 1, "DS18B20 Temp Probe": 1 };
  if (STOCK_ITEMS.includes(product)) return { [product]: 1 };
  return {};
}

/** Sum units over [{ product, qty }]. */
export function unitsFor(lines) {
  const total = {};
  for (const { product, qty = 1 } of lines) {
    for (const [k, n] of Object.entries(unitsForProduct(product))) total[k] = (total[k] || 0) + n * qty;
  }
  return total;
}

/**
 * Check an order against stock. Returns { ok, shortfall: [{item, have, need}], backordered: [{item, lead_time}] }.
 * A store outage never blocks a sale — it reports ok.
 */
export async function checkAvailability(units) {
  const shortfall = [];
  const backordered = [];
  for (const [name, need] of Object.entries(units)) {
    if (!DEFAULTS[name]) continue;
    const it = await getItem(name);
    if (it.stock >= need) continue;
    if (it.backorder) backordered.push({ item: name, lead_time: it.lead_time });
    else shortfall.push({ item: name, have: Math.max(0, it.stock), need });
  }
  return { ok: shortfall.length === 0, shortfall, backordered };
}

/** Count paid units out of stock. Backorder items may go negative (= owed to customers). */
export async function decrement(units) {
  const after = {};
  for (const [name, n] of Object.entries(units)) {
    if (!DEFAULTS[name] || !n) continue;
    const it = await getItem(name);
    const next = it.backorder ? it.stock - n : Math.max(0, it.stock - n);
    after[name] = await setItem(name, { ...it, stock: next });
  }
  return after;
}
