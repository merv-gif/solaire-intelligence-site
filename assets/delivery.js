/* Delivery wording that follows the checkout (21 Dec 2026). The pages are written for today:
     data-free="…"  what it says once the free delivery special is over (empty: hidden)
     data-calc="…"  what it says once delivery is worked out at checkout
   Until then nothing changes. The last day of the special is in netlify/functions/lib/prices.js.
   scripts/delivery-wording.mjs does the same to the published pages, for Google. */
(function () {
  function apply(d) {
    document.querySelectorAll('[data-free],[data-calc]').forEach(function (el) {
      var t = !d.free && el.hasAttribute('data-free') ? el.getAttribute('data-free') : d.on ? el.getAttribute('data-calc') : null;
      if (t === null) return;
      if (t) el.textContent = t; else el.hidden = true;
    });
  }
  window.SIDelivery = fetch('/.netlify/functions/delivery')
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) { d = d || { on: false, free: true }; apply(d); return d; })
    .catch(function () { return { on: false, free: true }; });
})();
