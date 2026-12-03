// Minimal Upstash Redis REST client (same store as stock). Zero dependencies.
// Env: UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN

function conf() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error("Upstash env vars not configured");
  return { url: url.replace(/\/$/, ""), token };
}

/** Run one Redis command, e.g. cmd("SET", "k", "v", "NX"). Returns `result`. */
export async function cmd(...args) {
  const c = conf();
  const res = await fetch(c.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(args.map(String)),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(`Upstash ${args[0]}: ${data.error || res.status}`);
  return data.result;
}

/** Several commands in one round trip. Returns an array of results. */
export async function pipeline(commands) {
  if (!commands.length) return [];
  const c = conf();
  const res = await fetch(`${c.url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands.map((a) => a.map(String))),
  });
  const data = await res.json().catch(() => []);
  if (!res.ok) throw new Error(`Upstash pipeline: ${res.status}`);
  return data.map((r) => (r && r.error ? null : r?.result));
}

export const getJSON = async (key) => {
  const v = await cmd("GET", key);
  return v ? JSON.parse(v) : null;
};
export const setJSON = (key, value, ttlSeconds) =>
  ttlSeconds ? cmd("SET", key, JSON.stringify(value), "EX", ttlSeconds) : cmd("SET", key, JSON.stringify(value));
