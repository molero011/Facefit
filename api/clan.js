// FaceFit: clãs dos streamers parceiros.
// O clã de cada pessoa fica no backup da conta (saves.data.clan), então não precisa de tabela nova.
// GET /api/clan?list=1  → streamers/clãs configurados (api/_streamers.js)
// GET /api/clan?top=1   → ranking de clãs da season (soma do XP da season dos membros)
// GET /api/clan?id=xyz  → membros do clã, ordenados pelo XP da season, e a posição do clã
const SB = 'https://bdszxaogniwbfeotkqmh.supabase.co';
const LIST = require('./_streamers');

const svcKey = () => process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';
async function db(path) {
  const k = svcKey();
  const r = await fetch(SB + path, { headers: Object.assign({ apikey: k }, k.startsWith('sb_') ? {} : { Authorization: 'Bearer ' + k }) });
  if (!r.ok) throw new Error(r.status + ' ' + (await r.text()).slice(0, 160));
  return r.json();
}
// season = mês no horário de Brasília (igual ao app)
const brNow = () => new Date(Date.now() - 3 * 3600e3);
const seasonId = () => { const d = brNow(); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'); };
// anti-trapaça: ninguém ganha mais que isso de XP por dia treinando de verdade
const plausible = p => (+p.season_xp || 0) <= brNow().getUTCDate() * 1500 + 2000;
const pub = c => ({ id: c.id, nome: c.nome, cor: c.cor || '#ff5500', aff: c.aff || {} });
const ID = /^[a-z0-9_]{2,30}$/;

let cache = { t: 0, data: null };
async function members(id) {
  const sv = await db('/rest/v1/saves?select=user_id&data->>clan=eq.' + encodeURIComponent(id) + '&limit=2000');
  const ids = sv.map(x => x.user_id).filter(Boolean);
  const sid = seasonId(), out = [];
  for (let i = 0; i < ids.length; i += 120) {
    const part = ids.slice(i, i + 120);
    const rows = await db('/rest/v1/profiles?select=id,nick,photo,frame,season,season_xp&id=in.(' + part.join(',') + ')');
    for (const p of rows) {
      const xp = p.season === sid && plausible(p) ? Math.round(+p.season_xp || 0) : 0;
      out.push({ id: p.id, nick: p.nick || 'Jogador', photo: p.photo || null, frame: p.frame || null, xp });
    }
  }
  out.sort((a, b) => b.xp - a.xp);
  return out;
}
async function ranking() {
  if (cache.data && Date.now() - cache.t < 60000) return cache.data;
  const res = [];
  for (const c of LIST) {
    if (!ID.test(c.id)) continue;
    const m = await members(c.id);
    res.push({ id: c.id, nome: c.nome, cor: c.cor || '#ff5500', n: m.length, xp: m.reduce((t, x) => t + x.xp, 0) });
  }
  res.sort((a, b) => b.xp - a.xp);
  cache = { t: Date.now(), data: res };
  return res;
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'method' });
  res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
  const q = req.query || {};
  try {
    if (q.list) return res.status(200).json(LIST.filter(c => ID.test(c.id)).map(pub));
    if (!svcKey()) return res.status(503).json({ error: 'nokey' });
    if (q.top) return res.status(200).json({ season: seasonId(), clans: await ranking() });
    const id = String(q.id || '').toLowerCase();
    const c = LIST.find(x => x.id === id);
    if (!c) return res.status(404).json({ error: 'clan' });
    const [m, r] = await Promise.all([members(id), ranking()]);
    const pos = r.findIndex(x => x.id === id) + 1;
    return res.status(200).json({ clan: pub(c), season: seasonId(), pos, of: r.length, n: m.length, xp: m.reduce((t, x) => t + x.xp, 0), members: m.slice(0, 100), clans: r });
  } catch (e) {
    return res.status(500).json({ error: 'fail', detail: String(e.message || e).slice(0, 200) });
  }
};
