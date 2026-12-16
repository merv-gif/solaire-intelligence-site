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
};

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

// The temperature add-on and Shellys ride free with anything else in the box.
export const RIDES_FREE = new Set(['Shelly Temp Add-on', 'Shelly 1PM Gen4', 'Shelly 1PM Gen4 2-Pack', 'Shelly 1PM Gen4 4-Pack']);
// Small parcels ship by courier at R100 in Gauteng, R150 elsewhere (15 Dec 2026).
export const SMALL_PARCEL = new Set(['Shelly Temp Add-on', 'Shelly 1PM Gen4', 'Shelly 1PM Gen4 2-Pack', 'Shelly 1PM Gen4 4-Pack']);
