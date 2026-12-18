// Trade desk: installers sign in with their SI app login and get trade prices (18 Dec 2026).
// POST { action: "login", email, password }  → session + trade price list
// POST { action: "refresh", refresh_token }   → a fresh session (tokens last an hour)
// POST { action: "me" } with Authorization: Bearer <token> → who, + trade price list
// Prices in the answer are cents incl VAT; the shop shows them excl VAT.

import { installerFromToken, passwordSignIn, refreshSession } from "./lib/trade.js";
import { PRICES, TRADE_PRICES } from "./lib/prices.js";

const json = (statusCode, body) => ({ statusCode, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(body) });
const NOT_INSTALLER = "This login isn't an approved SI installer yet. Apply at solaire-intelligence.co.za/installers and Merv will call you.";

function tradeList() {
  const out = {};
  for (const name of Object.keys(PRICES)) out[name] = TRADE_PRICES[name] ?? PRICES[name];
  return out;
}

async function sessionAnswer(data) {
  const who = await installerFromToken(data.access_token);
  if (!who) return json(401, { error: "SIGN_IN", message: "Sign-in didn't work. Try again." });
  if (who.notInstaller) return json(403, { error: "NOT_INSTALLER", message: NOT_INSTALLER });
  return json(200, {
    session: { access_token: data.access_token, refresh_token: data.refresh_token, expires_at: data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600) },
    installer: { name: who.name, company: who.company, email: who.email, phone: who.phone, address: who.address, vat: who.vat },
    prices: tradeList(),
  });
}

export async function handler(event) {
  if (event.httpMethod !== "POST") return json(405, { error: "METHOD" });
  let body;
  try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "INVALID" }); }
  try {
    if (body.action === "login") {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!email || !password) return json(400, { error: "INVALID", message: "Enter your email and password." });
      const r = await passwordSignIn(email, password);
      if (!r.ok) return json(401, { error: "SIGN_IN", message: "Incorrect email or password. It's the same login as the SI app." });
      return sessionAnswer(r.data);
    }
    if (body.action === "refresh") {
      const r = await refreshSession(String(body.refresh_token || ""));
      if (!r.ok) return json(401, { error: "SIGN_IN", message: "Your trade sign-in has expired. Sign in again." });
      return sessionAnswer(r.data);
    }
    if (body.action === "me") {
      const token = (event.headers.authorization || "").replace(/^Bearer\s+/i, "");
      const who = await installerFromToken(token);
      if (!who) return json(401, { error: "SIGN_IN", message: "Your trade sign-in has expired. Sign in again." });
      if (who.notInstaller) return json(403, { error: "NOT_INSTALLER", message: NOT_INSTALLER });
      return json(200, { installer: { name: who.name, company: who.company, email: who.email, phone: who.phone, address: who.address, vat: who.vat }, prices: tradeList() });
    }
    return json(400, { error: "INVALID" });
  } catch (err) {
    console.error("trade %s failed:", body.action, err.message);
    return json(502, { error: "SERVER", message: "The trade desk can't be reached right now. Try again in a minute." });
  }
}
