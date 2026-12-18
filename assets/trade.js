/* Trade desk, browser side (18 Dec 2026). Installers sign in with their SI app login; the
   session lives in this browser only (localStorage "si-trade"). Prices are cents incl VAT —
   the server (create-checkout) decides what is charged, this only shows it. */
(function () {
  var KEY = 'si-trade';
  function read() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
  function write(v) { try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY); } catch (e) {} }
  function call(body, token) {
    var h = { 'Content-Type': 'application/json' };
    if (token) h.Authorization = 'Bearer ' + token;
    return fetch('/.netlify/functions/trade', { method: 'POST', headers: h, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); });
  }
  var SITrade = {
    /** The stored trade sign-in, or null. */
    current: function () { var t = read(); return t && t.session && t.prices ? t : null; },
    /** A sign-in that is good for at least a few minutes (refreshed if needed), or null. */
    fresh: function () {
      var t = SITrade.current();
      if (!t) return Promise.resolve(null);
      if ((t.session.expires_at || 0) * 1000 > Date.now() + 5 * 60 * 1000) return Promise.resolve(t);
      return call({ action: 'refresh', refresh_token: t.session.refresh_token }).then(function (r) {
        if (!r.ok) { write(null); return null; }
        write(r.data); return r.data;
      }).catch(function () { return t; });
    },
    signIn: function (email, password) {
      return call({ action: 'login', email: email, password: password }).then(function (r) {
        if (r.ok) write(r.data);
        return r;
      });
    },
    signOut: function () { write(null); },
    /** Trade price (cents incl VAT) for a product, or null when not signed in. */
    price: function (product) { var t = SITrade.current(); return t && t.prices[product] != null ? t.prices[product] : null; },
    excl: function (cents) { return Math.round(cents / 1.15); },
    fmt2: function (cents) { var c = Math.round(Math.abs(cents)); return (cents < 0 ? '-' : '') + 'R' + String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + String(c % 100).padStart(2, '0'); }
  };
  window.SITrade = SITrade;
})();
