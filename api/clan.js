// FaceFit: clãs.
// Dois tipos:
//   - clã de streamer: configurado em api/_streamers.js (id tipo "fulano"; link facefit.top/?s=fulano)
//   - clã de amigos: qualquer pessoa cria no app (id tipo "cl-ab12cd"); a definição fica no backup do dono (saves.data.myClan)
// O clã de cada pessoa fica no backup dela (saves.data.clan). Não precisa de tabela nova.
// GET /api/clan?list=1        → clãs de streamer configurados
// GET /api/clan?top=1         → ranking de todos os clãs (XP da season dos membros)
// GET /api/clan?id=xyz[&fresh=1] → dados de um clã + membros + posição
const SB = 'https://bdszxaogniwbfeotkqmh.supabase.co';
const LIST = require('./_streamers');

const svcKey = () => process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';
async function db(path) {
  const k = svcKey();
  const r = await fetch(SB + path, { headers: Object.assign({ apikey: k }, k.startsWith('sb_') ? {} : { Authorization: 'Bearer ' + k }) });
  if (!r.ok) throw new Error(r.status + ' ' + (await r.text()).slice(0, 160));
  return r.json();
}
// o Supabase devolve no máximo 1000 linhas por vez: busca em páginas
async function dbAll(path) {
  const out = [];
  for (let off = 0; off < 100000; off += 1000) {
    const rows = await db(path + '&order=user_id&limit=1000&offset=' + off);
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}
const brNow = () => new Date(Date.now() - 3 * 3600e3);
const seasonId = () => { const d = brNow(); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'); };
// anti-trapaça: ninguém ganha mais que isso de XP da season treinando de verdade
const plausible = p => (+p.season_xp || 0) <= brNow().getUTCDate() * 1500 + 2000;
const SID = /^[a-z0-9_]{2,30}$/;           // streamer
const UID = /^cl-[a-z0-9]{6}$/;            // clã de amigos
const COLORS = ['#ff5500', '#7c3aed', '#0ea5e9', '#22c55e', '#eab308', '#ec4899', '#ef4444', '#14b8a6'];
const cleanName = s => String(s || '').replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 20);

let cache = { t: 0, data: null };
async function build() {
  // 1) definições: streamers + clãs criados por usuários
  const defs = new Map();
  for (const c of LIST) if (SID.test(c.id)) defs.set(c.id, { id: c.id, nome: c.nome, cor: c.cor || '#ff5500', kind: 'streamer', aff: c.aff || {} });
  const owners = await dbAll('/rest/v1/saves?select=user_id,myc:data->myClan&data->myClan=not.is.null');
  const cand = [];
  for (const o of owners) {
    const m = o.myc; if (!m || typeof m !== 'object') continue;
    const id = String(m.id || ''), nome = cleanName(m.nome);
    if (!UID.test(id) || nome.length < 2) continue;
    cand.push({ id, nome, cor: COLORS.includes(m.cor) ? m.cor : '#ff5500', kind: 'amigos', owner: o.user_id, t: +m.t || 0 });
  }
  cand.sort((a, b) => a.t - b.t); // id repetido: vale o mais antigo
  for (const c of cand) if (!defs.has(c.id)) defs.set(c.id, c);
  // 2) membros
  const mem = await dbAll('/rest/v1/saves?select=user_id,cl:data->>clan&data->>clan=not.is.null');
  const byClan = new Map(), uids = [];
  for (const m of mem) { if (!defs.has(m.cl)) continue; if (!byClan.has(m.cl)) byClan.set(m.cl, []); byClan.get(m.cl).push(m.user_id); uids.push(m.user_id); }
  // 3) perfis (XP da season)
  const sid = seasonId(), prof = new Map();
  for (let i = 0; i < uids.length; i += 120) {
    const part = uids.slice(i, i + 120);
    const rows = await db('/rest/v1/profiles?select=id,nick,season,season_xp&id=in.(' + part.join(',') + ')');
    for (const p of rows) prof.set(p.id, { id: p.id, nick: p.nick || 'Jogador', xp: p.season === sid && plausible(p) ? Math.round(+p.season_xp || 0) : 0 });
  }
  const clans = [];
  for (const d of defs.values()) {
    const ms = (byClan.get(d.id) || []).map(u => prof.get(u) || { id: u, nick: 'Jogador', xp: 0 }).sort((a, b) => b.xp - a.xp);
    clans.push(Object.assign({}, d, { n: ms.length, xp: ms.reduce((t, x) => t + x.xp, 0), members: ms }));
  }
  // clã de amigos sem ninguém (dono saiu) não aparece
  const vis = clans.filter(c => c.kind === 'streamer' || c.n > 0).sort((a, b) => b.xp - a.xp || b.n - a.n);
  cache = { t: Date.now(), data: { season: sid, clans: vis } };
  return cache.data;
}
async function data(fresh) {
  if (cache.data && Date.now() - cache.t < (fresh ? 3000 : 60000)) return cache.data;
  return build();
}
const pub = c => ({ id: c.id, nome: c.nome, cor: c.cor, kind: c.kind, aff: c.kind === 'streamer' ? c.aff : {}, owner: c.owner || null });

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'method' });
  const q = req.query || {};
  try {
    if (q.list) { res.setHeader('Cache-Control', 's-maxage=60'); return res.status(200).json(LIST.filter(c => SID.test(c.id)).map(c => pub({ id: c.id, nome: c.nome, cor: c.cor || '#ff5500', kind: 'streamer', aff: c.aff || {} }))); }
    if (!svcKey()) return res.status(503).json({ error: 'nokey' });
    let D = await data(!!q.fresh);
    if (q.top) return res.status(200).json({ season: D.season, clans: D.clans.slice(0, 100).map(c => Object.assign(pub(c), { n: c.n, xp: c.xp })) });
    const id = String(q.id || '').toLowerCase();
    let c = D.clans.find(x => x.id === id);
    // clã recém-criado ou recém-entrado ainda fora do cache: reconstrói uma vez
    if (!c && (UID.test(id) || SID.test(id)) && Date.now() - cache.t > 5000) { D = await build(); c = D.clans.find(x => x.id === id); }
    if (!c) return res.status(404).json({ error: 'clan' });
    const pos = D.clans.indexOf(c) + 1;
    return res.status(200).json({ clan: pub(c), season: D.season, pos, of: D.clans.length, n: c.n, xp: c.xp, members: c.members.slice(0, 100), clans: D.clans.slice(0, 20).map(x => Object.assign(pub(x), { n: x.n, xp: x.xp })) });
  } catch (e) {
    return res.status(500).json({ error: 'fail', detail: String(e.message || e).slice(0, 200) });
  }
};
