/* ============================================================================
 * maria-chat.js — Maria on solaire-intelligence.co.za (16 Dec 2026)
 * ============================================================================
 * The same Maria as the app's "Ask Maria", as a chat bubble on every page.
 * One <script src="/maria-chat.js" defer></script> before </body> is all a
 * page needs. Self-contained: its own styles inside a shadow root, so nothing
 * on the site can break it and it can't break the site.
 *
 * Talks to the maria-assist edge function with NO credentials — that makes it
 * the website channel: no plant data, rate-limited per visitor, and Maria
 * sends people to the app when she'd need to see their system.
 *
 * The button floats mid-screen on the right edge (Merv, 16 Dec 2026); the
 * chat opens in its place.
 *
 * The opening runs here and costs nothing: "Are you installing a new device?"
 * Yes → what are you installing → homeowner or installer → Maria walks them
 * through it one step at a time (Done / I'm stuck). No → a few common topics,
 * or ask anything. "Talk to a person" opens WhatsApp directly.
 *
 * The conversation survives page changes (sessionStorage), so someone reading
 * the gateway page can keep chatting on the checkout page.
 * ========================================================================== */
(function () {
  if (window.__mariaChat) return;
  window.__mariaChat = true;

  var ENDPOINT = "https://zgwwgtkfqmsqklqnujms.supabase.co/functions/v1/maria-assist";
  var WA = "https://wa.me/27664179672";
  var STORE = "si-maria-chat-v1";

  // ── WhatsApp source tag (16 Dec 2026) ──────────────────────────────────────
  // Maria answers 066 417 9672 on WhatsApp too, and files every chat as a lead.
  // Any WhatsApp link clicked on this site — page buttons or this chat — gets
  // "(via website: <page>)" added to its message, so the lead shows where it
  // came from. One capture-phase listener; composedPath() reaches the links
  // inside this chat's shadow root as well.
  function waTag(href, page) {
    try {
      var u = new URL(href);
      if (!/(^|\.)wa\.me$/.test(u.hostname) || /\(via website:/.test(u.searchParams.get("text") || "")) return href;
      var t = u.searchParams.get("text") || "Hi";
      // Build the query by hand: URLSearchParams writes spaces as "+", which WhatsApp shows literally.
      return u.origin + u.pathname + "?text=" + encodeURIComponent(t + "\n\n(via website: " + page + ")");
    } catch (e) { return href; }
  }
  function pageName() {
    var p = location.pathname.replace(/\.html$/, "").replace(/^\/+|\/+$/g, "");
    return p || "home";
  }
  document.addEventListener("click", function (e) {
    var path = e.composedPath ? e.composedPath() : [e.target];
    for (var i = 0; i < path.length; i++) {
      var a = path[i];
      if (a && a.tagName === "A" && a.href && a.href.indexOf("wa.me/") !== -1) {
        a.href = waTag(a.href, pageName() + (a.getRootNode && a.getRootNode() !== document ? " · Maria chat" : ""));
        return;
      }
    }
  }, true);

  var DEVICES = ["SI Gateway", "SI Water", "Shelly switch", "Sonoff switch", "Something else"];
  var TOPICS = ["Will it work with my inverter?", "How does SI work?", "Something isn't working", "Prices & buying", "Talk to a person"];

  var state = load() || { open: false, stage: "open", device: "", id: null, key: null, msgs: [], rated: false };
  var busy = false;

  function load() { try { return JSON.parse(sessionStorage.getItem(STORE) || "null"); } catch (e) { return null; } }
  function save() { try { sessionStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* private mode */ } }

  // ── DOM ──────────────────────────────────────────────────────────────────
  var host = document.createElement("div");
  host.id = "si-maria";
  document.body.appendChild(host);
  var root = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;

  root.innerHTML =
    "<style>" +
    ":host{all:initial}" +
    "*{box-sizing:border-box;font-family:var(--sans,Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif)}" +
    ".fab{position:fixed;right:16px;top:50%;transform:translateY(-50%);z-index:2147483000;display:flex;align-items:center;gap:10px;border:0;background:none;cursor:pointer;padding:0}" +
    ".fab.hide{display:none}" +
    ".fab .m{width:58px;height:58px;border-radius:50%;background:var(--accent,#2fb5ff);color:#04121f;font-weight:800;font-size:24px;display:flex;align-items:center;justify-content:center;box-shadow:0 8px 28px rgba(0,0,0,.45)}" +
    ".fab .lbl{background:var(--panel,#111a2e);color:var(--text,#e6edf7);border:1px solid var(--line,#1f2d51);border-radius:999px;padding:8px 14px;font-size:14px;font-weight:600;box-shadow:0 4px 16px rgba(0,0,0,.3)}" +
    "@media (max-width:640px){.fab .lbl{display:none}}" +
    ".fab .m,.av{overflow:hidden;border:2px solid var(--accent,#2fb5ff)}.fab .m img,.av img{width:100%;height:100%;display:block}" +
    ".panel{position:fixed;right:16px;top:50%;transform:translateY(-50%);z-index:2147483000;width:380px;max-width:calc(100vw - 24px);height:min(620px,calc(100vh - 80px));display:none;flex-direction:column;background:var(--bg,#0b1220);color:var(--text,#e6edf7);border:1px solid var(--line,#1f2d51);border-radius:18px;box-shadow:0 18px 60px rgba(0,0,0,.55);overflow:hidden}" +
    "@media (max-width:640px){.panel{right:8px;left:8px;width:auto;max-width:none;height:calc(100vh - 40px)}}" +
    ".panel.open{display:flex}" +
    ".hd{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid var(--line,#1f2d51);background:var(--panel,#111a2e)}" +
    ".av{width:32px;height:32px;border-radius:50%;background:var(--accent,#2fb5ff);color:#04121f;font-weight:800;display:flex;align-items:center;justify-content:center;flex-shrink:0}" +
    ".hd .t{font-size:15px;font-weight:700;line-height:1.2}.hd .s{font-size:12px;color:var(--muted,#8ea1c2)}" +
    ".hd .x,.hd .r{margin-left:auto;background:none;border:0;color:var(--muted,#8ea1c2);font-size:20px;cursor:pointer;padding:4px 6px;border-radius:8px}.hd .r{margin-left:0;font-size:13px}" +
    ".hd .x:hover,.hd .r:hover{color:var(--text,#e6edf7);background:rgba(255,255,255,.06)}" +
    ".body{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:10px}" +
    ".row{display:flex}.row.me{justify-content:flex-end}" +
    ".b{max-width:88%;padding:9px 12px;border-radius:16px;font-size:14px;line-height:1.5;white-space:pre-wrap;word-wrap:break-word}" +
    ".maria .b{background:var(--panel,#111a2e);border:1px solid var(--line,#1f2d51);border-bottom-left-radius:6px}" +
    ".me .b{background:var(--accent,#2fb5ff);color:#04121f;border-bottom-right-radius:6px}" +
    ".b a{color:var(--accent,#2fb5ff);word-break:break-all}.me .b a{color:#04121f}" +
    ".ch{display:flex;flex-wrap:wrap;gap:8px;margin-top:2px}" +
    ".ch button{border:1px solid var(--accent,#2fb5ff);background:rgba(47,181,255,.1);color:var(--text,#e6edf7);border-radius:999px;padding:7px 13px;font-size:13px;font-weight:600;cursor:pointer}" +
    ".ch button:hover{background:rgba(47,181,255,.2)}" +
    ".wa{display:inline-flex;align-items:center;gap:8px;margin-top:6px;background:#22a35a;color:#fff;text-decoration:none;font-size:13px;font-weight:700;padding:9px 14px;border-radius:12px}" +
    ".typing{font-size:12px;color:var(--muted,#8ea1c2);padding-left:4px}" +
    ".rate{font-size:12px;color:var(--muted,#8ea1c2);display:flex;gap:8px;align-items:center}.rate button{background:none;border:0;cursor:pointer;font-size:16px}" +
    ".ft{border-top:1px solid var(--line,#1f2d51);padding:10px;background:var(--panel,#111a2e)}" +
    ".in{display:flex;gap:8px}" +
    ".in textarea{flex:1;resize:none;height:42px;max-height:110px;border-radius:12px;border:1px solid var(--line,#1f2d51);background:var(--bg,#0b1220);color:var(--text,#e6edf7);padding:10px 12px;font-size:14px;outline:none}" +
    ".in textarea:focus{border-color:var(--accent,#2fb5ff)}" +
    ".in button{border:0;border-radius:12px;background:var(--accent,#2fb5ff);color:#04121f;font-weight:700;padding:0 14px;cursor:pointer}.in button:disabled{opacity:.5;cursor:default}" +
    ".note{font-size:11px;color:var(--muted,#8ea1c2);margin-top:6px;line-height:1.4}" +
    "@media (prefers-reduced-motion:no-preference){.panel.open{animation:pop .18s ease-out}@keyframes pop{from{opacity:0;transform:translateY(calc(-50% + 8px))}to{opacity:1;transform:translateY(-50%)}}}" +
    "</style>" +
    '<button class="fab" aria-label="Ask Maria"><span class="lbl">Ask Maria</span><span class="m"><img src="/maria-avatar.svg" alt=""></span></button>' +
    '<div class="panel" role="dialog" aria-label="Maria, Solaire Intelligence">' +
    '  <div class="hd"><div class="av"><img src="/maria-avatar.svg" alt=""></div><div><div class="t">Maria</div><div class="s">Solaire Intelligence</div></div>' +
    '    <button class="x" aria-label="Close">×</button><button class="r" title="Start again">New chat</button></div>' +
    '  <div class="body" aria-live="polite"></div>' +
    '  <div class="ft"><form class="in"><textarea maxlength="2000" placeholder="Ask Maria anything…" aria-label="Message"></textarea><button type="submit">Send</button></form>' +
    '  <div class="note">Here Maria can\'t see your system. Signed in to the SI app, she can. Urgent? <a href="' + WA + '" target="_blank" rel="noopener" style="color:inherit">WhatsApp 066 417 9672</a></div></div>' +
    "</div>";

  var fab = root.querySelector(".fab");
  var panel = root.querySelector(".panel");
  var body = root.querySelector(".body");
  var form = root.querySelector("form");
  var ta = root.querySelector("textarea");
  var sendBtn = form.querySelector("button");

  fab.addEventListener("click", function () { toggle(!state.open); });
  root.querySelector(".x").addEventListener("click", function () { toggle(false); });
  root.querySelector(".r").addEventListener("click", restart);
  form.addEventListener("submit", function (e) { e.preventDefault(); var t = ta.value; ta.value = ""; send(t, state.stage === "help" ? { entry: "help" } : null); });
  ta.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event("submit")); } });

  function toggle(open) {
    state.open = open; save();
    panel.classList.toggle("open", open);
    fab.classList.toggle("hide", open);   // the panel sits where the button was; × closes it
    if (open) { if (!state.msgs.length) greet(); render(); setTimeout(function () { ta.focus(); }, 50); }
  }

  function greet() {
    state.stage = "open";
    state.msgs = [{ role: "maria", text: "Hi, I'm Maria from Solaire Intelligence. Are you installing a new device?", choices: ["Yes", "No"] }];
    save();
  }

  function restart() {
    state = { open: true, stage: "open", device: "", id: null, key: null, msgs: [], rated: false };
    greet(); render();
  }

  function say(m) {
    state.msgs.forEach(function (x) { delete x.choices; });
    state.msgs.push(m); save(); render();
  }

  // ── Rendering (text only — no HTML from the model is ever inserted) ──────
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function rich(s) {
    return esc(s)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`\n]+)`/g, '<strong style="color:var(--accent,#2fb5ff)">$1</strong>')
      .replace(/(https?:\/\/[^\s<)]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  }

  function render() {
    var html = "";
    var last = state.msgs.length - 1;
    var replies = 0;
    state.msgs.forEach(function (m, i) {
      if (m.role === "maria") replies++;
      html += '<div class="row ' + (m.role === "me" ? "me" : "maria") + '"><div><div class="b">' + rich(m.text) + "</div>";
      if (m.whatsapp) html += '<a class="wa" href="' + esc(m.whatsapp) + '" target="_blank" rel="noopener">Message the SI team on WhatsApp</a>';
      if (i === last && m.choices && m.choices.length && !busy) {
        html += '<div class="ch">' + m.choices.map(function (c) { return '<button type="button" data-c="' + esc(c) + '">' + esc(c) + "</button>"; }).join("") + "</div>";
      }
      html += "</div></div>";
    });
    if (busy) html += '<div class="typing">Maria is typing…</div>';
    if (state.id && replies >= 4 && !state.rated && !busy) {
      html += '<div class="rate">Was Maria helpful? <button data-r="1" aria-label="Yes">👍</button><button data-r="-1" aria-label="No">👎</button></div>';
    }
    body.innerHTML = html;
    Array.prototype.forEach.call(body.querySelectorAll("[data-c]"), function (b) {
      b.addEventListener("click", function () { choose(b.getAttribute("data-c")); });
    });
    Array.prototype.forEach.call(body.querySelectorAll("[data-r]"), function (b) {
      b.addEventListener("click", function () { rate(Number(b.getAttribute("data-r"))); });
    });
    sendBtn.disabled = busy;
    body.scrollTop = body.scrollHeight;
  }

  // ── The opening ──────────────────────────────────────────────────────────
  function choose(c) {
    if (c === "Talk to a person") {
      say({ role: "me", text: c });
      say({ role: "maria", text: "Of course. Tap below to WhatsApp the SI team, or email sales@solairesa.co.za.", whatsapp: WA });
      return;
    }
    if (state.stage === "open") {
      say({ role: "me", text: c });
      if (c === "Yes") { state.stage = "device"; say({ role: "maria", text: "Great — what are you installing?", choices: DEVICES }); }
      else { state.stage = "help"; say({ role: "maria", text: "No problem. What can I help with? You can also just type your question — ask me anything.", choices: TOPICS }); }
      return;
    }
    if (state.stage === "device") {
      say({ role: "me", text: c });
      if (c === "Something else") { state.stage = "chat"; say({ role: "maria", text: "Tell me what you're installing, and I'll take you through it." }); return; }
      state.device = c; state.stage = "who";
      say({ role: "maria", text: "Are you doing it yourself, or are you the installer or electrician?", choices: ["I'm the homeowner", "I'm the installer"] });
      return;
    }
    if (state.stage === "who") {
      var who = c.indexOf("installer") >= 0 ? "installer" : "homeowner";
      send("I'm installing a new " + state.device + ". I'm the " + who + ". Please walk me through it one step at a time.",
        { entry: "install", device: state.device, who: who, mode: "workflow" }, c);
      return;
    }
    send(c, state.stage === "help" ? { entry: "help", topic: c } : null);
  }

  // ── Talking to Maria ─────────────────────────────────────────────────────
  function send(text, context, shown) {
    text = String(text || "").trim();
    if (!text || busy) return;
    state.stage = "chat";
    say({ role: "me", text: shown || text });
    busy = true; render();
    var payload = { action: "chat", message: text, conversation_id: state.id, access_key: state.key };
    if (!state.id) {
      var ctx = context || { entry: "free" };
      ctx.page = location.pathname;
      ctx.small_screen = window.innerWidth < 700;
      payload.context = ctx;
    }
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 60000) : null;
    fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || !d.success) throw new Error((d && d.error) || "unavailable");
        if (d.conversation_id) state.id = d.conversation_id;
        if (d.access_key) state.key = d.access_key;
        busy = false;
        say({ role: "maria", text: d.reply, choices: d.choices || [], whatsapp: d.escalation && d.escalation.whatsapp_link });
      })
      .catch(function () {
        busy = false;
        say({ role: "maria", text: "Sorry — I can't reach my desk right now. Please WhatsApp the SI team on 066 417 9672, or try again in a moment.", whatsapp: WA });
      })
      .then(function () { if (timer) clearTimeout(timer); });
  }

  function rate(r) {
    state.rated = true; save(); render();
    fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "rate", conversation_id: state.id, access_key: state.key, rating: r }) }).catch(function () {});
  }

  // ── Opened from the app's QR / shared link (16 Dec 2026) ──────────────────
  // ?maria=install&d=gw&w=installer — someone is setting a device up with their
  // phone and opened Maria here, on a second screen, to read the steps. Start
  // straight in that walk-through. ?maria=open just opens the chat.
  // The parameters are removed from the address so a reload doesn't restart it.
  var CODES = { gw: "SI Gateway", water: "SI Water", shelly: "Shelly switch", sonoff: "Sonoff switch" };
  var linked = false;
  try {
    var q = new URLSearchParams(location.search);
    var how = q.get("maria"), d = CODES[q.get("d") || ""], w = q.get("w") === "installer" ? "installer" : "homeowner";
    if (how) {
      q.delete("maria"); q.delete("d"); q.delete("w");
      var rest = q.toString();
      history.replaceState(null, "", location.pathname + (rest ? "?" + rest : "") + location.hash);
    }
    if (how === "install" && d) {
      linked = true;
      state = { open: true, stage: "chat", device: d, id: null, key: null, rated: false,
        msgs: [{ role: "maria", text: "Hi, I'm Maria. Keep me open on this screen and use your phone for the setup." }] };
      toggle(true);
      send("I'm installing a new " + d + ". I'm the " + w + ". I've opened you on a second screen. Please walk me through it one step at a time.",
        { entry: "install", device: d, who: w, mode: "workflow", second_screen: true }, "Installing: " + d);
    } else if (how === "open") {
      linked = true;
      toggle(true);
    }
  } catch (e) { /* old browser: normal behaviour */ }

  if (!linked && state.open) toggle(true);
})();
