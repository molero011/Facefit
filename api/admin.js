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

// cache de quem é admin por token (evita 2 idas ao Supabase em cada clique do painel)
const ADMC = new Map();
async function whoIsAdmin(auth) {
  const c = ADMC.get(auth); if (c && Date.now() - c.t < 300000) return c.id;
  const id = await whoIsAdmin0(auth);
  if (ADMC.size > 200) ADMC.clear(); ADMC.set(auth, { id, t: Date.now() });
  return id;
}
async function whoIsAdmin0(auth) {
  const ur = await fetch(SB + '/auth/v1/user', { headers: { apikey: ANON, Authorization: auth } });
  if (!ur.ok) return null;
  const u = await ur.json();
  if (!u || !u.id) return null;
  const uids = list(process.env.ADMIN_UIDS);
  if (uids.length) return uids.includes(u.id.toLowerCase()) ? u.id : null;
  const nicks = list(process.env.ADMIN_NICKS || 'molero,wenzel');
  const pr = await fetch(SB + '/rest/v1/profiles?select=nick&id=eq.' + u.id, { headers: { apikey: ANON, Authorization: auth } });
  const p = pr.ok ? await pr.json() : null;
  // nick exato (sem tirar espaço): "molero " com espaço no fim NÃO vira admin
  const raw = p && p[0] && String(p[0].nick || '');
  if (!raw || !/^[A-Za-z0-9_.\-]{3,20}$/.test(raw)) return null;
  return nicks.includes(raw.toLowerCase()) ? u.id : null;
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
    if (b.action === 'ptinv') {
      // convite pra virar personal trainer: código assinado (sem tabela). Cada convite vale pra 1 personal.
      const r = require('crypto').randomBytes(6).toString('hex');
      const sig = require('crypto').createHmac('sha256', svcKey()).update('ptinv:' + r).digest('hex').slice(0, 12);
      return res.status(200).json({ code: r + '-' + sig });
    }
    if (b.action === 'mkcoach') {
      // admin transforma a conta em personal: deixa um convite assinado na conta da pessoa (o app dela cria o painel sozinho)
      const uid = String(b.uid || ''); if (!/^[0-9a-f-]{36}$/i.test(uid)) return res.status(400).json({ error: 'uid' });
      const r = require('crypto').randomBytes(6).toString('hex');
      const code = r + '-' + require('crypto').createHmac('sha256', svcKey()).update('ptinv:' + r).digest('hex').slice(0, 12);
      await db('/rest/v1/payments', { method: 'POST', body: JSON.stringify({ id: 'ptg_' + Date.now() + '_' + r.slice(0, 6), uid, event: 'admin', item: 'ptinv:' + code, offer: 'admin:' + admin, amount: 0, fp: 0, days: 0, status: 'ptinv' }) });
      try {
        const P = require('./push.js').helpers, K = P.vapid(svcKey());
        const subs = await P.db('/rest/v1/push_subs?select=endpoint,p256dh,auth&user_id=eq.' + uid, svcKey());
        for (const sb of subs) { try { await P.sendPush(sb, { title: 'Você agora é personal trainer 🏋️', body: 'Seu painel de personal foi liberado. Abre a aba Personal.', tag: 'ptgrant', url: '/#coach' }, K); } catch (e) {} }
      } catch (e) {}
      return res.status(200).json({ ok: true });
    }
    if (b.action === 'search') {
      const q = String(b.q || '').trim().replace(/[%*,()]/g, '').slice(0, 30);
      if (!q) return res.status(200).json({ users: [] });
      const users = await db('/rest/v1/profiles?select=id,nick,lvl,elo,premium_until&nick=ilike.*' + encodeURIComponent(q) + '*&order=elo.desc&limit=15');
      const ids = users.map(u => u.id);
      let fp = {};
      if (ids.length) { const pays = await db('/rest/v1/payments?select=uid,fp&status=eq.paid&uid=in.(' + ids.join(',') + ')'); for (const p of pays) fp[p.uid] = (fp[p.uid] || 0) + (p.fp || 0); }
      return res.status(200).json({ users: users.map(u => ({ ...u, fp_extra: fp[u.id] || 0 })) });
    }
    if (b.action === 'stats') {
      const cnt = async q => { const r = await fetch(SB + '/rest/v1/' + q, { headers: { apikey: svcKey(), ...(svcKey().startsWith('sb_') ? {} : { Authorization: 'Bearer ' + svcKey() }), Prefer: 'count=exact', Range: '0-0' } }); const cr = r.headers.get('content-range') || ''; return +(cr.split('/')[1] || 0) };
      const now = new Date().toISOString(), day = new Date(Date.now() - 864e5).toISOString(), wk = new Date(Date.now() - 7 * 864e5).toISOString();
      const [users, prem, new1, new7, act1, act7, pays] = await Promise.all([cnt('profiles?select=id'), cnt('profiles?select=id&premium_until=gt.' + now), cnt('profiles?select=id&created_at=gt.' + day), cnt('profiles?select=id&created_at=gt.' + wk), cnt('profiles?select=id&updated_at=gt.' + day), cnt('profiles?select=id&updated_at=gt.' + wk), cnt('payments?select=id&status=eq.paid&event=neq.admin')]);
      return res.status(200).json({ users, prem, new1, new7, act1, act7, pays });
    }
    if (b.action === 'recent' || b.action === 'top') {
      const ord = b.action === 'recent' ? 'created_at.desc.nullslast' : 'elo.desc';
      const users = await db('/rest/v1/profiles?select=id,nick,lvl,elo,premium_until,created_at,updated_at&order=' + ord + '&limit=25');
      return res.status(200).json({ users });
    }
    const uid = String(b.uid || '');
    if (!UUID.test(uid)) return res.status(400).json({ error: 'uid' });
    if (b.action === 'user') {
      const [p, pays, acts, sv] = await Promise.all([
        db('/rest/v1/profiles?select=*&id=eq.' + uid),
        db('/rest/v1/payments?select=id,item,fp,days,status,event,offer,amount,created_at&uid=eq.' + uid + '&order=created_at.desc&limit=40'),
        db('/rest/v1/activities?select=t,type,label,xp,rating,km,min&user_id=eq.' + uid + '&order=t.desc&limit=8').catch(() => []),
        db('/rest/v1/saves?select=updated_at,data&user_id=eq.' + uid).catch(() => [])]);
      const d = sv && sv[0] && sv[0].data || {}, A = Array.isArray(d.acts) ? d.acts : [];
      const save = sv && sv[0] ? { at: sv[0].updated_at, acts: A.length, lastDay: A.length ? A[A.length - 1].day : null, foodDays: d.food ? Object.keys(d.food).length : 0, owned: Array.isArray(d.owned) ? d.owned.length : 0, freezes: d.freezes || 0, spent: d.spent || 0, email: (d.sb && d.sb.email) || null } : null;
      const pr = (p && p[0]) || {}; delete pr.photo;
      return res.status(200).json({ profile: pr, pays: pays || [], acts: acts || [], save });
    }
    const G = (item, fp = 0, days = 0) => grantRow(uid, admin, fp, days, item);
    if (b.action === 'xp') {
      const v = Math.round(+b.xp || 0); if (!v || Math.abs(v) > 500000) return res.status(400).json({ error: 'xp' });
      await G('admin_xp:' + v); return res.status(200).json({ ok: true });
    }
    if (b.action === 'lvl') {
      const v = Math.round(+b.lvl || 0); if (!(v >= 1 && v <= 250)) return res.status(400).json({ error: 'lvl' });
      await G('admin_lvl:' + v); return res.status(200).json({ ok: true });
    }
    if (b.action === 'item') {
      const ids = (Array.isArray(b.ids) ? b.ids : [b.id]).map(x => String(x || '')).filter(x => /^[a-z]{1,3}\d{1,4}$/i.test(x)).slice(0, 80);
      if (!ids.length) return res.status(400).json({ error: 'item' });
      for (const id of ids) await G('admin_item:' + id); return res.status(200).json({ ok: true, n: ids.length });
    }
    if (b.action === 'freeze') {
      const v = Math.round(+b.n || 0); if (!(v >= 1 && v <= 30)) return res.status(400).json({ error: 'n' });
      await G('admin_freeze:' + v); return res.status(200).json({ ok: true });
    }
    if (b.action === 'msg') {
      const t = String(b.text || '').replace(/[<>]/g, '').trim().slice(0, 280); if (!t) return res.status(400).json({ error: 'text' });
      await G('admin_msg:' + t); return res.status(200).json({ ok: true });
    }
    if (b.action === 'revoke') {
      const id = String(b.id || ''); if (!/^adm_[\w]+$/.test(id)) return res.status(400).json({ error: 'id' });
      await db('/rest/v1/payments?id=eq.' + id + '&uid=eq.' + uid, { method: 'PATCH', body: JSON.stringify({ status: 'refunded' }) });
      return res.status(200).json({ ok: true });
    }
    if (b.action === 'nick') {
      const n = String(b.nick || '').trim(); if (!/^[\w.\-]{3,20}$/.test(n)) return res.status(400).json({ error: 'nick' });
      const ex = await db('/rest/v1/profiles?select=id&nick=ilike.' + encodeURIComponent(n));
      if (ex.some(x => x.id !== uid)) return res.status(409).json({ error: 'taken' });
      await db('/rest/v1/profiles?id=eq.' + uid, { method: 'PATCH', body: JSON.stringify({ nick: n }) }); await G('admin_nick:' + n);
      return res.status(200).json({ ok: true });
    }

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
      // não apaga o backup: grava um marcador de reset, assim qualquer aparelho logado com dados antigos se zera em vez de reenviar o progresso velho
      await db('/rest/v1/saves?on_conflict=user_id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ user_id: uid, data: { resetAt: Date.now() }, updated_at: new Date().toISOString() }) });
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
