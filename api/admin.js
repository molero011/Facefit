// FaceFit: painel admin (só Molero e Wenzel).
// Toda checagem é feita AQUI no servidor: o app só mostra o botão se este endpoint disser que a conta é admin,
// e cada ação confere de novo. Mesmo que alguém force o botão a aparecer, o servidor recusa.
//
// Quem é admin: nicks em ADMIN_NICKS (variável na Vercel, separados por vírgula). Padrão: molero,wenzel.
// Opcional e mais forte: ADMIN_UIDS com os ids das contas (aí o nick deixa de valer).
// Precisa de SUPABASE_SERVICE_ROLE_KEY (ou SUPABASE_SECRET_KEY), a mesma do webhook da Cakto.
const SB = 'https://bdszxaogniwbfeotkqmh.supabase.co';
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJkc3p4YW9nbml3YmZlb3RrcW1oIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyNzE4MTQsImV4cCI6MjExMTg0NzgxNH0.JblDy3LoGkqzETRbg3ztEtz93V71lz4tZCQ1B6_RJvw';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const list = v => String(v || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
const svcKey = () => process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';

async function db(path, opt = {}) {
  const k = svcKey();
  const r = await fetch(SB + path, { ...opt, headers: { apikey: k, ...(k.startsWith('sb_') ? {} : { Authorization: 'Bearer ' + k }), 'Content-Type': 'application/json', Prefer: 'return=representation', ...(opt.headers || {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error(r.status + ' ' + t.slice(0, 200));
  return t ? JSON.parse(t) : null;
}

async function whoIsAdmin(auth) {
  const ur = await fetch(SB + '/auth/v1/user', { headers: { apikey: ANON, Authorization: auth } });
  if (!ur.ok) return null;
  const u = await ur.json();
  if (!u || !u.id) return null;
  const uids = list(process.env.ADMIN_UIDS);
  if (uids.length) return uids.includes(u.id.toLowerCase()) ? u.id : null;
  const nicks = list(process.env.ADMIN_NICKS || 'molero,wenzel');
  const pr = await fetch(SB + '/rest/v1/profiles?select=nick&id=eq.' + u.id, { headers: { apikey: ANON, Authorization: auth } });
  const p = pr.ok ? await pr.json() : null;
  const nick = p && p[0] && String(p[0].nick || '').trim().toLowerCase();
  return nick && nicks.includes(nick) ? u.id : null;
}

async function setPremUntil(uid, until) {
  await db('/rest/v1/profiles?id=eq.' + uid, { method: 'PATCH', body: JSON.stringify({ premium_until: until }) });
}
const grantRow = (uid, by, fp, days, note) => db('/rest/v1/payments', { method: 'POST', body: JSON.stringify({ id: 'adm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8), uid, event: 'admin', item: note, offer: 'admin:' + by, amount: 0, fp, days, status: 'paid' }) });

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).end();
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return res.status(401).json({ error: 'login' });
  let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } } b = b || {};
  let admin = null;
  try { admin = await whoIsAdmin(auth); } catch (e) { return res.status(500).json({ error: 'fail' }); }
  if (b.action === 'me') return res.status(200).json({ admin: !!admin, ready: !!svcKey() });
  if (!admin) return res.status(403).json({ error: 'forbidden' });
  if (!svcKey()) return res.status(503).json({ error: 'nokey' });

  try {
    if (b.action === 'search') {
      const q = String(b.q || '').trim().replace(/[%*,()]/g, '').slice(0, 30);
      if (!q) return res.status(200).json({ users: [] });
      const users = await db('/rest/v1/profiles?select=id,nick,lvl,elo,premium_until&nick=ilike.*' + encodeURIComponent(q) + '*&order=elo.desc&limit=15');
      const ids = users.map(u => u.id);
      let fp = {};
      if (ids.length) { const pays = await db('/rest/v1/payments?select=uid,fp&status=eq.paid&uid=in.(' + ids.join(',') + ')'); for (const p of pays) fp[p.uid] = (fp[p.uid] || 0) + (p.fp || 0); }
      return res.status(200).json({ users: users.map(u => ({ ...u, fp_extra: fp[u.id] || 0 })) });
    }
    const uid = String(b.uid || '');
    if (!UUID.test(uid)) return res.status(400).json({ error: 'uid' });

    if (b.action === 'premium') {
      const days = b.days === 'forever' ? 'forever' : Math.round(+b.days || 0);
      if (days !== 'forever' && !(days >= 1 && days <= 3660)) return res.status(400).json({ error: 'days' });
      const p = await db('/rest/v1/profiles?select=premium_until&id=eq.' + uid);
      const cur = p && p[0] && p[0].premium_until ? new Date(p[0].premium_until).getTime() : 0;
      const until = days === 'forever' ? '2099-12-31T23:59:59Z' : new Date(Math.max(Date.now(), cur) + days * 864e5).toISOString();
      await setPremUntil(uid, until);
      await grantRow(uid, admin, 0, days === 'forever' ? 30000 : days, 'admin_prem');
      return res.status(200).json({ ok: true, until });
    }
    if (b.action === 'unpremium') {
      await setPremUntil(uid, null);
      await db('/rest/v1/payments?uid=eq.' + uid + '&days=gt.0&status=eq.paid', { method: 'PATCH', body: JSON.stringify({ status: 'refunded' }) });
      return res.status(200).json({ ok: true });
    }
    if (b.action === 'fp') {
      const fp = Math.round(+b.fp || 0);
      if (!fp || Math.abs(fp) > 1000000) return res.status(400).json({ error: 'fp' });
      await grantRow(uid, admin, fp, 0, 'admin_fp');
      return res.status(200).json({ ok: true });
    }
    if (b.action === 'wipe') {
      // zera tudo da conta no servidor: Premium, compras/presentes, backup na nuvem e treinos. A conta e o nick continuam.
      await setPremUntil(uid, null);
      await db('/rest/v1/payments?uid=eq.' + uid, { method: 'DELETE' });
      await db('/rest/v1/saves?user_id=eq.' + uid, { method: 'DELETE' });
      await db('/rest/v1/activities?user_id=eq.' + uid, { method: 'DELETE' });
      try { await db('/rest/v1/profiles?id=eq.' + uid, { method: 'PATCH', body: JSON.stringify({ elo: 0, lvl: 1, workouts: 0, wins: 0, best_rating: 0, km: 0, streak: 0, season_xp: 0, trial_used: false }) }); } catch (e) {}
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: 'action' });
  } catch (e) {
    console.error('admin', e.message);
    return res.status(500).json({ error: 'db', detail: e.message.slice(0, 120) });
  }
};
