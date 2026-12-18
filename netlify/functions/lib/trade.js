// Trade desk sign-in (18 Dec 2026). Installers sign in with their SI app (SI Portal) login.
// Trade prices go to an active profile that is EITHER profiles.role 'installer'/'admin' OR an
// active member of an active installer organisation (installer_org_members) — the org model
// from the access architecture; a member can carry profiles.role 'client' (e.g. merv@riddsaqua).
// That approval is made in the SI app after Merv's call. No codes to hand out.
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (the same project the SI app uses)

function cfg() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase env vars not set");
  return { url: url.replace(/\/$/, ""), key };
}

async function gotrue(path, body) {
  const c = cfg();
  const res = await fetch(`${c.url}/auth/v1/${path}`, {
    method: "POST",
    headers: { apikey: c.key, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

/** The installer behind an SI app access token, or null (bad/expired token, not an approved installer). */
export async function installerFromToken(token) {
  if (!token || typeof token !== "string" || token.length > 4000) return null;
  const c = cfg();
  const u = await fetch(`${c.url}/auth/v1/user`, { headers: { apikey: c.key, Authorization: `Bearer ${token}` } });
  if (!u.ok) return null;
  const user = await u.json().catch(() => null);
  if (!user?.id) return null;
  const p = await fetch(
    `${c.url}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=email,full_name,company_name,phone,role,status`,
    { headers: { apikey: c.key, Authorization: `Bearer ${c.key}` } },
  );
  const rows = p.ok ? await p.json().catch(() => []) : [];
  const prof = rows[0];
  if (!prof || prof.status !== "active") return { notInstaller: true, email: user.email };
  // Active installer organisation(s) this person belongs to.
  const m = await fetch(
    `${c.url}/rest/v1/installer_org_members?profile_id=eq.${encodeURIComponent(user.id)}&status=eq.active&select=installer_orgs(name,status)`,
    { headers: { apikey: c.key, Authorization: `Bearer ${c.key}` } },
  );
  const orgs = (m.ok ? await m.json().catch(() => []) : [])
    .map((r) => r.installer_orgs).filter((o) => o && o.status === "active");
  const isInstaller = ["installer", "admin"].includes(prof.role) || orgs.length > 0;
  if (!isInstaller) return { notInstaller: true, email: user.email };
  // An org named after an email address (e.g. "sales@solairesa.co.za") isn't a company name.
  const orgName = (orgs.find((o) => o.name && !o.name.includes("@")) || {}).name || "";
  const email = (prof.email || user.email || "").toLowerCase();
  // Their installer application (/installers form), if any: the only place an address and VAT number live.
  let app = {};
  try {
    const a = await fetch(
      `${c.url}/rest/v1/installer_applications?email=ilike.${encodeURIComponent(email)}&select=company_name,contact_person,phone,address,vat_number&order=created_at.desc&limit=1`,
      { headers: { apikey: c.key, Authorization: `Bearer ${c.key}` } },
    );
    app = (a.ok ? (await a.json().catch(() => []))[0] : null) || {};
  } catch { app = {}; }
  const clean = (v) => String(v || "").trim();
  return {
    userId: user.id,
    email,
    name: clean(prof.full_name || app.contact_person),
    company: clean(prof.company_name || app.company_name || orgName),
    phone: clean(prof.phone || app.phone),
    address: clean(app.address),
    vat: clean(app.vat_number),
  };
}

export async function passwordSignIn(email, password) {
  return gotrue("token?grant_type=password", { email, password });
}
export async function refreshSession(refreshToken) {
  return gotrue("token?grant_type=refresh_token", { refresh_token: refreshToken });
}
