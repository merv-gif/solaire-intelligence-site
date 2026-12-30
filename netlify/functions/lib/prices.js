// Price list and delivery rules — single source of truth for checkout AND for
// the read-only prices endpoint that Maria (SI support) quotes from (16 Dec 2026).
// Change a price here and both follow. Cents, incl VAT.

// Price list (cents) — single source of truth server-side
export const PRICES = {
  'SI Gateway': 185000,
  'SI Water':   789900,
  'SI Pool':    720000,
  // SI Smart Pack: SI Gateway + N x Shelly 1PM Gen4 (Dec 2026)
  'SI Smart Pack (1 Shelly)':  239900,
  'SI Smart Pack (2 Shellys)': 289900,
  'SI Smart Pack (3 Shellys)': 349900,
  'SI Smart Pack (4 Shellys)': 399900,
  // Shelly Plus Add-on + DS18B20 temperature probe
  'Shelly Temp Add-on':        49900,
  // Shellys on their own, for customers who already have a gateway (15 Dec 2026).
  // Shelly's own list prices incl VAT (Herholdt's base price x 1.15).
  'Shelly 1PM Gen4':           59900,
  'Shelly 1PM Gen4 2-Pack':   114900,
  'Shelly 1PM Gen4 4-Pack':   229900,
  // Gateway accessories (18 Dec 2026) — the same price for everyone, trade included.
  'RJ45 Splitter':             25000,   // parallel inverters onto one gateway
  'CAN/RS485 Splitter':        45000,   // battery and gateway sharing a combined CAN/485/BMS port
  'Ethernet Cable':            19000,   // an extra lead, when the one in the box won't do
};

// Trade desk (18 Dec 2026, Merv): what an approved installer pays, cents incl VAT.
// Shown excl VAT on the trade desk. Anything not listed here sells at PRICES.
//   Gateway R1,400 · Water R4,900 · Pool R5,400 · Shellys (and the Shelly add-on) list price less 15%
//   Smart Packs = gateway trade + the Shellys less 15% (3 Shellys = a 2-pack + a single)
//   Splitters and cable: the same as everyone.
const less15 = (c) => Math.round(c * 0.85);
export const TRADE_PRICES = {
  'SI Gateway': 140000,
  'SI Water':   490000,
  'SI Pool':    540000,
  'Shelly 1PM Gen4':        less15(59900),    // 50915
  'Shelly 1PM Gen4 2-Pack': less15(114900),   // 97665
  'Shelly 1PM Gen4 4-Pack': less15(229900),   // 195415
  'Shelly Temp Add-on':     less15(49900),    // 42415
  'SI Smart Pack (1 Shelly)':  140000 + less15(59900),                    // 190915
  'SI Smart Pack (2 Shellys)': 140000 + less15(114900),                   // 237665
  'SI Smart Pack (3 Shellys)': 140000 + less15(114900) + less15(59900),   // 288580
  'SI Smart Pack (4 Shellys)': 140000 + less15(229900),                   // 335415
};
export const tradePriceOf = (product) => TRADE_PRICES[product] ?? PRICES[product];

// Delivery, in cents, per product. SI Gateway ships free (launch promo).
// A mixed cart pays the highest single shipping charge, not the sum.
export const SHIPPING_BY_PRODUCT = {
  'SI Gateway': 0,
  'SI Water':   16000,
  'SI Pool':    16000,
  'SI Smart Pack (1 Shelly)':  0,
  'SI Smart Pack (2 Shellys)': 0,
  'SI Smart Pack (3 Shellys)': 0,
  'SI Smart Pack (4 Shellys)': 0,
  'Shelly Temp Add-on':        16000,
  'Shelly 1PM Gen4':           16000,
  'Shelly 1PM Gen4 2-Pack':    16000,
  'Shelly 1PM Gen4 4-Pack':    16000,
};
export const DEFAULT_SHIPPING = 16000;

// Small things ride free with anything else in the box.
export const RIDES_FREE = new Set(['Shelly Temp Add-on', 'Shelly 1PM Gen4', 'Shelly 1PM Gen4 2-Pack', 'Shelly 1PM Gen4 4-Pack',
  'RJ45 Splitter', 'CAN/RS485 Splitter', 'Ethernet Cable']);
// Small parcels ship by courier at R100 in Gauteng, R150 elsewhere (15 Dec 2026).
export const SMALL_PARCEL = new Set([...RIDES_FREE]);

// ── Calculated delivery (The Courier Guy), 21 Dec 2026 ─────────────────────
// Used by lib/delivery.js. It switches on by itself once COURIER_GUY_KEY is set in Netlify.
// An order with something not measured yet pays the flat rules above (Merv, 30 Dec 2026).

// "Free delivery" on the gateway and Smart Packs is a special (Merv, 21 Dec 2026). This is its
// last day, South African time. From the next day those orders pay for delivery like the rest.
export const FREE_DELIVERY_ENDS = '2027-01-31';

// Each product packed and ready to go: outside of the box in cm, weight in kg. null = not measured yet.
export const BOXES = {
  'SI Gateway':                { l: 15, w: 10, h: 10, kg: 0.3 },   // Merv, 30 Dec 2026
  'SI Water':                  null,
  'SI Pool':                   null,
  'SI Smart Pack (1 Shelly)':  null,
  'SI Smart Pack (2 Shellys)': null,
  'SI Smart Pack (3 Shellys)': null,
  'SI Smart Pack (4 Shellys)': null,
  'Shelly 1PM Gen4':           null,
  'Shelly 1PM Gen4 2-Pack':    null,
  'Shelly 1PM Gen4 4-Pack':    null,
  'Shelly Temp Add-on':        null,
  'RJ45 Splitter':             null,
  'CAN/RS485 Splitter':        null,
  'Ethernet Cable':            null,
};   // e.g. 'SI Gateway': { l: 20, w: 15, h: 8, kg: 0.6 },
