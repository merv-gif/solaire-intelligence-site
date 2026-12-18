// Stock counts in Upstash Redis — same keys and encoding as netlify/functions/stock.js
// (key "stock:<Product>", value {"stock","threshold","lead_time"} stored as plain JSON).
// Env: UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN

const TRACKED = ["SI Gateway", "SI Water", "SI Pool", "RJ45 Splitter", "CAN/RS485 Splitter"];

function cfg() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}

async function kvGet(key) {
  const c = cfg(); if (!c) throw new Error("Upstash env vars not set");
  const res = await fetch(`${c.url}/get/${encodeURIComponent(key)}`, { headers: { Authorization: `Bearer ${c.token}` } });
  if (!res.ok) throw new Error(`Upstash GET ${res.status}`);
  let { result: v } = await res.json();
  for (let i = 0; i < 3 && typeof v === "string"; i++) v = JSON.parse(v); // tolerate old double-encoded saves
  return v && typeof v === "object" ? v : null;
}

async function kvSet(key, value) {
  const c = cfg(); if (!c) throw new Error("Upstash env vars not set");
  const res = await fetch(`${c.url}/set/${encodeURIComponent(key)}`, {
    method: "POST", headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(value),
  });
  if (!res.ok) throw new Error(`Upstash SET ${res.status}: ${await res.text()}`);
}

/**
 * Units per tracked product in an order.
 * Cart orders: metadata.items like "SI Gateway (Sunsynk/Deye 8kW single phase) ×1, Shelly Temp Add-on ×1".
 * Single-product orders: metadata.product, quantity 1.
 * An SI Smart Pack contains one SI Gateway.
 */
export function unitsInOrder(meta = {}) {
  const out = {};
  const add = (name, n) => {
    const prod = /^SI Smart Pack/i.test(name) ? "SI Gateway" : TRACKED.find((t) => name.startsWith(t));
    if (prod) out[prod] = (out[prod] || 0) + n;
  };
  if (meta.items) {
    // Every item starts with a capital (SI …, Shelly …, RJ45 Splitter …), so split before each one.
    for (const part of String(meta.items).split(/,\s*(?=[A-Z])/)) {
      const m = part.match(/×\s*(\d+)\s*$/);
      add(part.trim(), m ? parseInt(m[1], 10) : 1);
    }
  } else if (meta.product) {
    add(String(meta.product), 1);
  }
  return out;
}

/** Take paid units off stock. Never goes below 0. Returns [{product, from, to}]. */
export async function decrementStock(units) {
  const changes = [];
  for (const [product, n] of Object.entries(units)) {
    const key = `stock:${product}`;
    const cur = await kvGet(key);
    if (!cur) { console.warn("No stock record for %s — not decremented", product); continue; }
    const from = parseInt(cur.stock, 10) || 0;
    const to = Math.max(0, from - n);
    await kvSet(key, { ...cur, stock: to });
    changes.push({ product, from, to });
  }
  return changes;
}
