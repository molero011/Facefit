// FaceFit: painel do personal trainer.
// Nada de tabela nova: tudo fica no backup (saves.data) de cada um.
//   personal: saves.data.coach = {id, nome, cref, cor, t, plans, blocked, alunos:{uid:{metas, agenda, dieta, nota}}, sent:[treinos registrados pelo personal]}
//   aluno:    saves.data.myCoach = 'pt-xxxxxx'
// GET /api/coach?list=1              → personais (uid, id, nome) pra marcar "PERSONAL" no app
// GET /api/coach?who=UID             → se a pessoa é personal e/ou quem é o personal dela (pro perfil)
// GET /api/coach?id=pt-xxxxxx        → dados públicos + ranking dos alunos
//        com login do aluno: + treinos, metas, agenda, dieta e treinos registrados pelo personal
//        com login do dono:  + painel (alunos com último treino, treinos com/sem personal, metas)
// GET /api/coach?id=pt-xxxxxx&aluno=UID (só o dono) → como o aluno está comendo e treinando
// GET /api/coach?inv=CODIGO         → convite de personal válido / já usado
// GET /api/coach?convites=1         → personais que me convidaram (aluno aceita e entra no ranking)
// GET /api/coach?cron=1              → lembrete diário "hoje tem treino" (Vercel Cron)
const crypto = require('crypto');
const SB = 'https://bdszxaogniwbfeotkqmh.supabase.co';
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJkc3p4YW9nbml3YmZlb3RrcW1oIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyNzE4MTQsImV4cCI6MjExMTg0NzgxNH0.JblDy3LoGkqzETRbg3ztEtz93V71lz4tZCQ1B6_RJvw';

const svcKey = () => process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';
const SBU = () => process.env.FF_SB_URL || SB; // só pra teste local
async function db(path) {
  const k = svcKey();
  const r = await fetch(SBU() + path, { headers: Object.assign({ apikey: k }, k.startsWith('sb_') ? {} : { Authorization: 'Bearer ' + k }) });
  if (!r.ok) throw new Error(r.status + ' ' + (await r.text()).slice(0, 160));
  return r.json();
}
async function dbAll(path) {
  const out = [];
  for (let off = 0; off < 100000; off += 1000) {
    const rows = await db(path + '&order=user_id&limit=1000&offset=' + off);
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}
async function whoAmI(auth) {
  if (!auth || !/^Bearer /.test(auth)) return null;
  try {
    const r = await fetch(SBU() + '/auth/v1/user', { headers: { apikey: ANON, Authorization: auth } });
    if (!r.ok) return null;
    const u = await r.json();
    return u && u.id ? u.id : null;
  } catch (e) { return null; }
}
const brNow = () => new Date(Date.now() - 3 * 3600e3);
const brDay = t => { const d = new Date((t || Date.now()) - 3 * 3600e3); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0'); };
const seasonId = () => { const d = brNow(); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'); };
const plausible = p => (+p.season_xp || 0) <= brNow().getUTCDate() * 1500 + 2000;
const PID = /^pt-[a-z0-9]{6}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLORS = ['#ff5500', '#7c3aed', '#0ea5e9', '#22c55e', '#eab308', '#ec4899', '#ef4444', '#14b8a6'];
const txt = (s, n) => String(s || '').replace(/[^\p{L}\p{N} ._/()+,-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, n);
const txtL = (s, n) => String(s || '').replace(/[<>\u0000-\u0009\u000b-\u001f]/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);
const int = (v, a, b) => Math.max(a, Math.min(b, Math.round(+v || 0)));
const num = (v, a, b, d) => { const x = Math.max(a, Math.min(b, +v || 0)); const m = Math.pow(10, d || 0); return Math.round(x * m) / m; };
function cleanStep(x) {
  if (!Array.isArray(x)) return null;
  // x[5] = {s:[[kg,reps],...], r: descanso em s, n: nota} (cada série com seu peso)
  const ex = o => { if (!o || typeof o !== 'object' || !Array.isArray(o.s) || !o.s.length) return null; const r = { s: o.s.slice(0, 10).map(v => [num(Array.isArray(v) ? v[0] : 0, 0, 500, 1), int(Array.isArray(v) ? v[1] : 1, 1, 600)]), r: int(o.r || 60, 15, 600) }; if (o.n) r.n = txtL(o.n, 140).replace(/\n/g, ' '); return r; };
  if (x[0] === 'gym') { const n = txt(x[1], 40); if (!n) return null; const s = ['gym', n, int(x[2], 1, 10), int(x[3], 1, 100)]; const e = ex(x[5]); if (+x[4] > 0 || e) s.push(+x[4] > 0 ? Math.min(500, Math.round(+x[4] * 10) / 10) : 0); if (e) { s[2] = e.s.length; s[3] = e.s[0][1]; s.push(e); } return s; }
  if (x[0] === 'cal') { const s = ['cal', int(x[1], 0, 200), int(x[2], 1, 10), int(x[3], 1, 600)]; const e = ex(x[5]); if (e) { s[2] = e.s.length; s[3] = e.s[0][1]; s.push(0, e); } return s; }
  if (x[0] === 'run' || x[0] === 'tm') return [x[0]];
  return null;
}
function cleanPlan(p) {
  if (!p || typeof p !== 'object') return null;
  const id = String(p.id || ''); if (!/^p[a-z0-9]{6}$/.test(id)) return null;
  const st = (Array.isArray(p.st) ? p.st : []).slice(0, 30).map(cleanStep).filter(Boolean);
  if (!st.length) return null;
  const bi = (Array.isArray(p.bi) ? p.bi : []).map(i => int(i, 0, 29)).filter(i => i < st.length - 1);
  const to = p.to === 'all' || !Array.isArray(p.to) ? 'all' : p.to.filter(u => UUID.test(String(u))).slice(0, 500);
  return { id, n: txt(p.n, 30) || 'Treino', d: txt(p.d, 60), c: COLORS.includes(p.c) ? p.c : '#ff5500', st, bi: [...new Set(bi)], to, t: +p.t || 0 };
}
// metas, agenda e dieta que o personal definiu pra um aluno
function cleanAluno(a) {
  if (!a || typeof a !== 'object') return null;
  const o = {};
  if (+a.k) o.k = int(a.k, 1200, 5000);
  if (+a.p) o.p = int(a.p, 30, 400);
  if (+a.a) o.a = int(a.a, 1000, 6000);
  if (+a.tm) o.tm = int(a.tm, 5, 1500);
  if (+a.tr) o.tr = int(a.tr, 1, 7);
  if (a.ag && Array.isArray(a.ag.d) && /^([01]\d|2[0-3]):[0-5]\d$/.test(String(a.ag.h || ''))) {
    const d = [...new Set(a.ag.d.map(x => int(x, 0, 6)))].sort();
    if (d.length) o.ag = { d, h: a.ag.h, l: txt(a.ag.l, 40) };
  }
  if (Array.isArray(a.rot)) {
    // rotina: cada dia com horário e treino ({d: 0-6, h: 'HH:MM', p: id do treino, l: texto})
    const seen = new Set(), rot = [];
    for (const r of a.rot.slice(0, 7)) { const d = int(r && r.d, 0, 6); if (seen.has(d) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(r && r.h || ''))) continue; seen.add(d); const x = { d, h: r.h }; if (/^p[a-z0-9]{6}$/.test(String(r.p || ''))) x.p = r.p; if (r.l) x.l = txt(r.l, 40); rot.push(x); }
    if (rot.length) { o.rot = rot.sort((p, q) => p.d - q.d); if (!o.ag) o.ag = { d: o.rot.map(r => r.d), h: o.rot[0].h, l: '' }; }
  }
  if (Array.isArray(a.dieta)) { const d = a.dieta.slice(0, 8).map(m => { if (!m) return null; const r = { m: txt(m.m, 24), t: txtL(m.t, 300) }; if (+m.k) r.k = int(m.k, 0, 3000); if (+m.p) r.p = int(m.p, 0, 300); if (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(m.h || ''))) r.h = m.h; return r; }).filter(m => m && m.m && m.t); if (d.length) o.dieta = d; }
  if (a.nota) o.nota = txtL(a.nota, 300);
  if (Array.isArray(a.av)) {
    // avaliação física: peso, % de gordura e medidas (cm)
    const av = a.av.slice(-40).map(x => {
      if (!x || !/^\d{4}-\d{2}-\d{2}$/.test(String(x.d || ''))) return null;
      const m = {}; if (x.m && typeof x.m === 'object') for (const k of AVK) if (+x.m[k]) m[k] = num(x.m[k], 10, 250, 1);
      const r = { id: txt(x.id, 10) || 'a', d: x.d, m };
      if (+x.w) r.w = num(x.w, 20, 400, 1); if (+x.bf) r.bf = num(x.bf, 2, 70, 1); if (x.n) r.n = txtL(x.n, 300);
      return r;
    }).filter(Boolean).sort((p, q) => p.d < q.d ? -1 : p.d > q.d ? 1 : 0).slice(-30);
    if (av.length) o.av = av;
  }
  o.t = +a.t || 0;
  return o;
}
const TYPES = ['gym', 'cal', 'run', 'tm'];
const AVK = ['peito', 'bracoD', 'bracoE', 'antebraco', 'cintura', 'abdomen', 'quadril', 'coxaD', 'coxaE', 'pant'];
// treino que o personal registrou no celular dele pro aluno
function cleanSent(e) {
  if (!e || typeof e !== 'object' || !UUID.test(String(e.to || '')) || !e.a || !TYPES.includes(e.a.type)) return null;
  const a = e.a, t = +e.t || 0; if (!t || t > Date.now() + 600e3) return null;
  const o = { type: a.type, label: txt(a.label, 40) || 'Treino', base: num(a.base, 1, 250, 1), min: num(a.min, 0, 180, 2), kcal: int(a.kcal, 0, 2000), info: txt(a.info, 80) };
  if (+a.reps) o.reps = int(a.reps, 0, 3000);
  if (+a.km) o.km = num(a.km, 0, 60, 2);
  if (+a.plan) { o.plan = int(a.plan, 1, 10); o.done = int(a.done, 0, 10); }
  return { id: int(e.id, 1, 9e15), to: e.to, t, day: brDay(t), a: o };
}

// só vira personal quem recebeu convite do Felipe ou do Wenzel (código assinado no painel admin)
const INV = /^[0-9a-f]{12}-[0-9a-f]{12}$/;
function invOk(code) {
  code = String(code || ''); if (!INV.test(code)) return false;
  const [r, sig] = code.split('-');
  const want = crypto.createHmac('sha256', svcKey()).update('ptinv:' + r).digest('hex').slice(0, 12);
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want));
}
// exercícios criados pelo personal (com tutorial feito pela IA)
const GRP = ['Peito', 'Costas', 'Perna', 'Ombro', 'Bíceps', 'Tríceps', 'Core'];
function cleanExs(L) {
  return (Array.isArray(L) ? L : []).slice(0, 80).map(e => e && typeof e === 'object' && txt(e.n, 40) ? { n: txt(e.n, 40), g: GRP.includes(e.g) ? e.g : 'Peito', mu: txt(e.mu, 30), eq: txt(e.eq, 20), b: txt(e.b, 40), steps: (Array.isArray(e.steps) ? e.steps : []).slice(0, 5).map(x => txtL(x, 160)).filter(Boolean), tip: txtL(e.tip, 160), x: num(e.x, 0.5, 1.8, 2) || 1 } : null).filter(Boolean);
}
let cache = { t: 0, data: null };
// contas que o admin liberou como personal (convite deixado em payments com status 'ptinv')
let grCache = { t: 0, v: [] };
async function granted() {
  if (Date.now() - grCache.t < 4000) return grCache.v;
  try {
    const r = await db('/rest/v1/payments?select=uid,item&status=eq.ptinv&order=created_at.asc&limit=2000'), m = new Map();
    for (const x of r) { const code = String(x.item || '').slice(6); if (x.uid && invOk(code) && !m.has(x.uid)) m.set(x.uid, code); }
    grCache = { t: Date.now(), v: [...m.entries()].map(([uid, code]) => ({ uid, code })) };
  } catch (e) { grCache.t = Date.now(); }
  return grCache.v;
}
function parseCoach(owner, c) {
  const id = String(c.id || ''), nome = txt(c.nome, 30);
  if (!PID.test(id) || nome.length < 2) return null;
  const inv = String(c.inv || ''); if (!invOk(inv)) return null;
  return { id, owner, inv, nome, cref: txt(c.cref, 20), cidade: txt(c.cidade, 30), preco: txt(c.preco, 40), bio: txtL(c.bio, 160).replace(/\n/g, ' '), cor: COLORS.includes(c.cor) ? c.cor : '#ff5500', t: +c.t || 0,
    plans: (Array.isArray(c.plans) ? c.plans : []).slice(0, 40).map(cleanPlan).filter(Boolean),
    blocked: new Set((Array.isArray(c.blocked) ? c.blocked : []).map(String)),
    invites: new Set((Array.isArray(c.invites) ? c.invites : []).slice(-300).map(String).filter(u => UUID.test(u))), exs: cleanExs(c.exs), rankOn: c.rankOn !== false, invT: c.invT && typeof c.invT === 'object' ? c.invT : {} };
}
async function build() {
  const rows = await dbAll('/rest/v1/saves?select=user_id,co:data->coach&data->coach=not.is.null');
  const cand = [];
  for (const r of rows) { if (r.co && typeof r.co === 'object') { const c = parseCoach(r.user_id, r.co); if (c) cand.push(c); } }
  cand.sort((a, b) => a.t - b.t);
  const coaches = new Map(), byOwner = new Map();
  const usedInv = new Map();
  for (const c of cand) { if (coaches.has(c.id) || byOwner.has(c.owner) || usedInv.has(c.inv)) continue; coaches.set(c.id, c); byOwner.set(c.owner, c); usedInv.set(c.inv, c.owner); }
  grCache.t = 0;
  let gr = (await granted()).filter(g => !byOwner.has(g.uid) && !usedInv.has(g.code) && !coaches.has('pt-' + g.code.slice(0, 6)));
  const grSkip = new Set((await granted()).map(g => g.uid).filter(u => !gr.some(g => g.uid === u) && !byOwner.has(u)));
  if (gr.length) {
    const off = await db('/rest/v1/saves?select=user_id,g:data->>ptGrantOff&user_id=in.(' + gr.map(g => g.uid).join(',') + ')');
    const offM = new Map(off.map(r => [r.user_id, r.g]));
    gr = gr.filter(g => { if (offM.get(g.uid) === g.code) { grSkip.add(g.uid); return false; } return true; });
  }
  if (gr.length) {
    const ps = await db('/rest/v1/profiles?select=id,nick&id=in.(' + gr.map(g => g.uid).join(',') + ')');
    const nk = new Map(ps.map(p => [p.id, p.nick]));
    for (const g of gr) {
      const c = { id: 'pt-' + g.code.slice(0, 6), owner: g.uid, inv: g.code, nome: txt(nk.get(g.uid), 30) || 'Personal', cref: '', cidade: '', preco: '', bio: '', cor: '#7c3aed', t: Date.now(), plans: [], blocked: new Set(), invites: new Set(), granted: true };
      coaches.set(c.id, c); byOwner.set(c.owner, c); usedInv.set(c.inv, c.owner);
    }
  }
  const st = await dbAll('/rest/v1/saves?select=user_id,mc:data->>myCoach&data->>myCoach=not.is.null');
  const studentsOf = new Map(), coachOf = new Map(), uids = [];
  for (const s of st) {
    const c = coaches.get(s.mc); if (!c || c.blocked.has(s.user_id) || c.owner === s.user_id) continue;
    if (!studentsOf.has(c.id)) studentsOf.set(c.id, []);
    studentsOf.get(c.id).push(s.user_id); coachOf.set(s.user_id, c.id); uids.push(s.user_id);
  }
  const sid = seasonId(), prof = new Map();
  for (let i = 0; i < uids.length; i += 120) {
    const part = uids.slice(i, i + 120);
    const ps = await db('/rest/v1/profiles?select=id,nick,season,season_xp,workouts&id=in.(' + part.join(',') + ')');
    for (const p of ps) prof.set(p.id, { id: p.id, nick: p.nick || 'Aluno', xp: p.season === sid && plausible(p) ? Math.round(+p.season_xp || 0) : 0, workouts: +p.workouts || 0 });
  }
  cache = { t: Date.now(), data: { grSkip, usedInv, coaches, byOwner, studentsOf, coachOf, prof } };
  return cache.data;
}
async function data(fresh) {
  if (cache.data && Date.now() - cache.t < (fresh ? 3000 : 60000)) return cache.data;
  return build();
}
// o backup do personal, sempre fresco (metas/treinos acabaram de mudar)
async function coachRow(owner) {
  const r = (await db('/rest/v1/saves?select=co:data->coach&user_id=eq.' + owner))[0];
  const c = r && r.co && typeof r.co === 'object' ? r.co : {};
  const alunos = {};
  if (c.alunos && typeof c.alunos === 'object') for (const u of Object.keys(c.alunos).slice(0, 500)) { if (UUID.test(u)) { const a = cleanAluno(c.alunos[u]); if (a) alunos[u] = a; } }
  const sent = (Array.isArray(c.sent) ? c.sent : []).slice(-200).map(cleanSent).filter(Boolean);
  // no máximo 4 treinos registrados pelo personal por aluno por dia
  const cnt = {}, okSent = sent.filter(e => { const k = e.to + e.day; cnt[k] = (cnt[k] || 0) + 1; return cnt[k] <= 30; });
  return { full: parseCoach(owner, c), alunos, sent: okSent };
}
// resumo de hoje de cada aluno (comida, proteína, água, peso, dias treinados no mês) e pedido de saída
async function summary(uids, cid) {
  const out = new Map(), td = brDay(), m30 = brDay(Date.now() - 29 * 864e5);
  for (let i = 0; i < uids.length && i < 120; i += 25) {
    const part = uids.slice(i, i + 25);
    const rows = await db('/rest/v1/saves?select=user_id,f:data->food->' + encodeURIComponent('"' + td + '"') + ',w:data->water->' + encodeURIComponent('"' + td + '"') + ',ws:data->weights,a:data->acts,lv:data->ptLeave&user_id=in.(' + part.join(',') + ')');
    for (const r of rows) {
      const F = Array.isArray(r.f) ? r.f : [], A = Array.isArray(r.a) ? r.a : [], W = Array.isArray(r.ws) ? r.ws : [];
      const lv = r.lv && typeof r.lv === 'object' && r.lv.c === cid ? +r.lv.t || 1 : 0;
      out.set(r.user_id, { k: F.reduce((s, x) => s + (+x.k || 0), 0), p: F.reduce((s, x) => s + (+x.p || 0), 0), meals: F.length, wa: +r.w || 0, kg: W.length ? num(W[W.length - 1].kg, 0, 400, 1) : 0,
        d30: new Set(A.filter(a => a && typeof a.day === 'string' && a.day >= m30).map(a => a.day)).size, today: A.some(a => a && a.day === td), leave: lv });
    }
  }
  return out;
}
const pub = c => ({ id: c.id, nome: c.nome, cref: c.cref, cor: c.cor, owner: c.owner, cidade: c.cidade, preco: c.preco, bio: c.bio });
// pedidos de aluno ("quero treinar com você"): ficam no backup de quem pediu (saves.data.ptReq = {to, msg, t})
async function requests(c, D) {
  const rows = await db('/rest/v1/saves?select=user_id,rq:data->ptReq&data->ptReq->>to=eq.' + c.id + '&limit=200');
  const out = [];
  for (const r of rows) {
    const q = r.rq; if (!q || typeof q !== 'object' || r.user_id === c.owner || D.coachOf.get(r.user_id) === c.id) continue;
    out.push({ id: r.user_id, msg: txtL(q.msg, 300), t: +q.t || 0 });
  }
  if (out.length) {
    const ps = await db('/rest/v1/profiles?select=id,nick&id=in.(' + out.map(x => x.id).join(',') + ')');
    const nk = new Map(ps.map(p => [p.id, p.nick])); out.forEach(x => { x.nick = nk.get(x.id) || 'Alguém'; });
  }
  return out.sort((a, b) => b.t - a.t);
}
function ranking(D, c) {
  return (D.studentsOf.get(c.id) || []).map(u => D.prof.get(u) || { id: u, nick: 'Aluno', xp: 0, workouts: 0 }).sort((a, b) => b.xp - a.xp);
}
// treinos de cada aluno nos últimos 7 dias (com e sem o personal)
async function activity(uids) {
  const out = new Map(); if (!uids.length) return out;
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  for (let i = 0; i < uids.length; i += 80) {
    const part = uids.slice(i, i + 80);
    const last = await db('/rest/v1/activities?select=user_id,t,label,type&user_id=in.(' + part.join(',') + ')&order=t.desc&limit=1000');
    for (const a of last) { const o = out.get(a.user_id) || { last: null, label: '', week: 0 }; if (!o.last) { o.last = a.t; o.label = a.label || a.type; } if (a.t >= since) o.week++; out.set(a.user_id, o); }
  }
  return out;
}
// como o aluno está indo: comida, água, treinos (com/sem personal), peso. Sem fotos.
async function alunoDetail(uid) {
  const r = (await db('/rest/v1/saves?select=f:data->food,w:data->water,a:data->acts,b:data->body,ws:data->weights&user_id=eq.' + uid))[0] || {};
  const days = []; for (let i = 0; i < 14; i++) days.push(brDay(Date.now() - i * 864e5));
  const food = {}, water = {};
  for (const d of days) {
    const L = r.f && Array.isArray(r.f[d]) ? r.f[d] : [];
    if (L.length) food[d] = L.slice(0, 40).map(x => ({ n: txt(x && x.n, 40), q: txt(x && x.q, 40), k: int(x && x.k, 0, 5000), p: int(x && x.p, 0, 400), m: txt(x && x.m, 12) }));
    if (r.w && +r.w[d]) water[d] = int(r.w[d], 0, 15000);
  }
  const since = brDay(Date.now() - 35 * 864e5);
  const acts = (Array.isArray(r.a) ? r.a : []).filter(a => a && typeof a.day === 'string' && a.day >= since).slice(-200).map(a => ({
    day: a.day, t: +a.t || 0, type: TYPES.includes(a.type) ? a.type : 'gym', label: txt(a.label, 40), min: num(a.min, 0, 600, 1), kcal: int(a.kcal, 0, 5000),
    reps: int(a.reps, 0, 5000), km: num(a.km, 0, 100, 2), xp: int(a.xp, 0, 5000), info: txt(a.info, 80), pt: a.pt ? 1 : 0, kg: num(a.kg, 0, 1000, 1), sets: int(a.sets, 0, 50) }));
  const b = r.b && typeof r.b === 'object' ? { w: num(r.b.w, 0, 400, 1), h: int(r.b.h, 0, 260), age: int(r.b.age, 0, 120), sex: r.b.sex === 'f' ? 'f' : 'm', goal: txt(r.b.goal, 12) } : null;
  const weights = (Array.isArray(r.ws) ? r.ws : []).slice(-12).map(x => ({ day: txt(x && x.day, 10), kg: num(x && x.kg, 0, 400, 1) }));
  return { food, water, acts, body: b, weights };
}

// lembrete diário (Vercel Cron). Com CRON_SECRET na Vercel, só a Vercel consegue chamar.
let cronDay = '';
async function cron(req, res) {
  const sec = process.env.CRON_SECRET, auth = req.headers && (req.headers.authorization || '');
  const ua = String((req.headers && req.headers['user-agent']) || '');
  const hh = new Date().getUTCHours();
  if (sec ? auth !== 'Bearer ' + sec : (!/vercel-cron/i.test(ua) || hh < 9 || hh > 11)) return res.status(401).json({ error: 'cron' });
  const today = brDay();
  if (cronDay === today) return res.status(200).json({ sent: 0, again: true });
  cronDay = today;
  const P = require('./push.js').helpers; const svc = svcKey(), K = P.vapid(svc);
  const D = await build(), wd = brNow().getUTCDay();
  let sent = 0;
  for (const c of D.coaches.values()) {
    const studs = D.studentsOf.get(c.id) || []; if (!studs.length) continue;
    const row = await coachRow(c.owner);
    for (const u of studs) {
      const a = row.alunos[u]; if (!a) continue;
      const rr = a.rot && a.rot.find(r => r.d === wd); if (rr) a.ag = { d: [wd], h: rr.h, l: rr.l || ((row.full && row.full.plans.find(p => p.id === rr.p)) || {}).n || '' };
      if (!a.ag || !a.ag.d.includes(wd)) continue;
      const subs = await P.db('/rest/v1/push_subs?select=endpoint,p256dh,auth&user_id=eq.' + u, svc);
      const payload = { title: 'Hoje tem treino às ' + a.ag.h + ' 💪', body: (a.ag.l ? a.ag.l + ' · ' : '') + c.nome + ' tá te esperando.', tag: 'ptag-' + today, url: '/#coach' };
      for (const s of subs) { try { const st = await P.sendPush(s, payload, K); if (st >= 200 && st < 300) sent++; } catch (e) {} }
    }
  }
  return res.status(200).json({ sent });
}

module.exports = async (req, res) => {
  // POST ?plans=1 → o personal sobe só os treinos (envio pequeno, funciona com internet ruim)
  if (req.method === 'POST' && req.query && req.query.plans) {
    try {
      const me = await whoAmI(req.headers && (req.headers.authorization || req.headers.Authorization));
      if (!me) return res.status(401).json({ error: 'auth' });
      let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
      const plans = (Array.isArray(b && b.plans) ? b.plans : []).slice(0, 40).map(cleanPlan).filter(Boolean);
      const row = (await db('/rest/v1/saves?select=data&user_id=eq.' + me))[0];
      const d = row && row.data && typeof row.data === 'object' ? row.data : null;
      if (!d || !d.coach || typeof d.coach !== 'object') return res.status(404).json({ error: 'coach' });
      // junta: o que veio do celular ganha; treino que só existe no servidor fica, a não ser que o celular diga que apagou
      const del = new Set((Array.isArray(b.del) ? b.del : []).map(String).slice(0, 200));
      const byId = new Map(); for (const p of (Array.isArray(d.coach.plans) ? d.coach.plans : [])) if (p && p.id && !del.has(String(p.id))) byId.set(String(p.id), p);
      for (const p of plans) byId.set(p.id, p);
      d.coach.plans = [...byId.values()].slice(-40);
      const k = svcKey();
      const r = await fetch(SBU() + '/rest/v1/saves?on_conflict=user_id', { method: 'POST', headers: Object.assign({ apikey: k, 'content-type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }, k.startsWith('sb_') ? {} : { Authorization: 'Bearer ' + k }), body: JSON.stringify({ user_id: me, data: d, updated_at: new Date().toISOString() }) });
      if (!r.ok) throw new Error(r.status + ' ' + (await r.text()).slice(0, 120));
      cache.t = 0;
      return res.status(200).json({ ok: 1, n: d.coach.plans.length, ids: d.coach.plans.map(p => p.id) });
    } catch (e) { return res.status(500).json({ error: String(e.message || e).slice(0, 160) }); }
  }
  if (req.method !== 'GET') return res.status(405).json({ error: 'method' });
  const q = req.query || {};
  try {
    if (!svcKey()) return res.status(503).json({ error: 'nokey' });
    if (q.cron || /vercel-cron/i.test(String((req.headers && req.headers['user-agent']) || ''))) return await cron(req, res);
    if (q.inv) {
      // o app confere o convite antes de mostrar "Criar meu painel"
      const code = String(q.inv); if (!invOk(code)) return res.status(200).json({ ok: false });
      const me = await whoAmI(req.headers && (req.headers.authorization || req.headers.Authorization));
      const D = await data(true), u = D.usedInv.get(code);
      return res.status(200).json({ ok: true, used: !!u && u !== me });
    }
    if (q.convites) {
      // convites que personais mandaram pra mim pelo meu perfil (lido do backup de cada personal)
      const me = await whoAmI(req.headers && (req.headers.authorization || req.headers.Authorization));
      if (!me) return res.status(401).json({ error: 'login' });
      let D = await data(false);
      if (Date.now() - cache.t > 8000) D = await build();
      // o app filtra o personal atual (assim não some convite se o servidor ainda achar que é aluno)
      return res.status(200).json([...D.coaches.values()].filter(c => c.invites.has(me) && c.owner !== me).map(c => Object.assign(pub(c), { t: +c.invT[me] || 0 })));
    }
    if (q.list) {
      let D = await data(false);
      if ((await granted()).some(g => !D.byOwner.has(g.uid) && !D.grSkip.has(g.uid)) && Date.now() - cache.t > 3000) D = await build();
      const out = [...D.coaches.values()].map(c => Object.assign(pub(c), { uid: c.owner, n: (D.studentsOf.get(c.id) || []).length }));
      return res.status(200).json(out);
    }
    if (q.who) {
      const uid = String(q.who); if (!UUID.test(uid)) return res.status(400).json({ error: 'who' });
      let D = await data(false);
      if (!D.byOwner.has(uid) && !D.grSkip.has(uid) && (await granted()).some(g => g.uid === uid) && Date.now() - cache.t > 3000) D = await build();
      const mine = D.byOwner.get(uid), cid = D.coachOf.get(uid), his = cid && D.coaches.get(cid);
      return res.status(200).json({ coach: mine ? Object.assign(pub(mine), { n: (D.studentsOf.get(mine.id) || []).length }) : null, myCoach: his ? pub(his) : null });
    }
    const id = String(q.id || '').toLowerCase();
    if (!PID.test(id)) return res.status(400).json({ error: 'id' });
    let D = await data(!!q.fresh), c = D.coaches.get(id);
    if (!c && Date.now() - cache.t > 5000) { D = await build(); c = D.coaches.get(id); }
    if (!c) return res.status(404).json({ error: 'coach' });
    const me = await whoAmI(req.headers && (req.headers.authorization || req.headers.Authorization));
    if (me && me !== c.owner && D.coachOf.get(me) !== c.id && Date.now() - cache.t > (q.fresh ? 2000 : 15000)) { D = await build(); c = D.coaches.get(id) || c; }
    const rk = ranking(D, c), out = { coach: pub(c), n: rk.length, ranking: rk.slice(0, 100).map(s => ({ id: s.id, nick: s.nick, xp: s.xp })) };
    if (!(me && (me === c.owner || D.coachOf.get(me) === c.id))) { out.ranking = []; }
    if (q.aluno) {
      if (Date.now() - cache.t > 3000) { D = await build(); c = D.coaches.get(id) || c; }
      const u = String(q.aluno);
      if (!me || me !== c.owner) return res.status(403).json({ error: 'dono' });
      if (!UUID.test(u) || D.coachOf.get(u) !== c.id) return res.status(404).json({ error: 'aluno' });
      return res.status(200).json(Object.assign({ id: u, nick: (D.prof.get(u) || {}).nick || 'Aluno' }, await alunoDetail(u)));
    }
    if (me && me === c.owner) {
      const row = await coachRow(c.owner), act = await activity(rk.map(s => s.id));
      const withPt = {}; for (const e of row.sent) if (e.t > Date.now() - 7 * 864e5) withPt[e.to] = (withPt[e.to] || 0) + 1;
      out.owner = true;
      let sm = new Map(); try { sm = await summary(rk.map(s => s.id), c.id); } catch (e) {}
      out.students = rk.map(s => Object.assign({}, s, act.get(s.id) || { last: null, label: '', week: 0 }, { withPt: withPt[s.id] || 0, sum: sm.get(s.id) || null }));
      out.rankOn = row.full ? row.full.rankOn : true;
      out.plans = row.full ? row.full.plans : c.plans;
      out.alunos = row.alunos;
      out.exs = row.full ? row.full.exs : [];
      out.reqs = await requests(c, D);
    } else if (me && D.coachOf.get(me) === c.id) {
      const row = await coachRow(c.owner), plans = row.full ? row.full.plans : c.plans;
      out.student = true;
      if (row.full && !row.full.rankOn) { out.ranking = []; out.rankOff = true; }
      out.plans = plans.filter(p => p.to === 'all' || p.to.includes(me)).map(p => ({ id: p.id, n: p.n, d: p.d, c: p.c, st: p.st, bi: p.bi, t: p.t }));
      out.me = row.alunos[me] || null;
      out.exs = row.full ? row.full.exs : [];
      out.sent = row.sent.filter(e => e.to === me && e.t > Date.now() - 14 * 864e5).map(e => ({ id: e.id, t: e.t, day: e.day, a: e.a }));
    }
    out.auth = !!me;
    return res.status(200).json(out);
  } catch (e) {
    return res.status(500).json({ error: 'fail', detail: String(e.message || e).slice(0, 200) });
  }
};

module.exports.invOk = invOk;
