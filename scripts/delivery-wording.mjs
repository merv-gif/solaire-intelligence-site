// Runs in the Netlify build, on the build's copy only. Once the free delivery special is over it takes
// "free delivery" out of what Google reads: the page text, the descriptions and the product data.
// Until then (and while calculated delivery is off) it changes nothing. See assets/delivery.js.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { deliveryState } from "../netlify/functions/lib/delivery.js";

const attr = (s) => s.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const text = (s) => attr(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

export function reword(html, { on, free }) {
  let s = html;
  if (on) s = s.replace(/<span data-calc="([^"]*)">[^<]*<\/span>/g, (_, t) => text(t));
  if (free) return s;
  return s
    .replace(/<span data-free="([^"]*)">[^<]*<\/span>/g, (_, t) => text(t))
    .replace(/(<meta [^>]*content="[^"]*?), free delivery(?: in South Africa)?/g, "$1")
    .replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g, (all, json) => {
      if (!json.includes('"shippingDetails"')) return all;
      const strip = (o) => {
        if (Array.isArray(o)) return o.map(strip);
        if (!o || typeof o !== "object") return typeof o === "string" ? o.replace(/, free delivery(?: in South Africa)?/g, "") : o;
        return Object.fromEntries(Object.entries(o).filter(([k]) => k !== "shippingDetails").map(([k, v]) => [k, strip(v)]));
      };
      return `<script type="application/ld+json">${JSON.stringify(strip(JSON.parse(json)))}</script>`;
    });
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const state = deliveryState();
  let n = 0;
  if (state.on) for (const f of readdirSync(".").filter((x) => x.endsWith(".html"))) {
    const before = readFileSync(f, "utf8");
    const after = reword(before, state);
    if (after !== before) { writeFileSync(f, after); n++; }
  }
  console.log(`delivery wording: calculated ${state.on ? "on" : "off"}, free special ${state.free ? "running" : "over"}, ${n} pages changed`);
}
