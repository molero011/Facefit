// FaceFit: notificações push (Web Push com VAPID + criptografia aes128gcm, sem dependências).
// Usa a mesma variável da Vercel do Steam: SUPABASE_SERVICE_ROLE_KEY (ou SUPABASE_SECRET_KEY).
// A chave VAPID é derivada dela, então não precisa configurar nada novo.
const crypto = require('crypto');
const SB = 'https://bdszxaogniwbfeotkqmh.supabase.co';
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJkc3p4YW9nbml3YmZlb3RrcW1oIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyNzE4MTQsImV4cCI6MjExMTg0NzgxNH0.JblDy3LoGkqzETRbg3ztEtz93V71lz4tZCQ1B6_RJvw';

const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();

function vapid(svc) {
  const d = hmac(svc, 'facefit-vapid-v1');
  const ec = crypto.createECDH('prime256v1');
  ec.setPrivateKey(d);
  return { d, pub: ec.getPublicKey() };
}
function jwt(aud, K) {
  const h = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const p = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:contato@facefit.top' }));
  const key = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: b64u(K.d), x: b64u(K.pub.subarray(1, 33)), y: b64u(K.pub.subarray(33, 65)) }, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from(h + '.' + p), { key, dsaEncoding: 'ieee-p1363' });
  return h + '.' + p + '.' + b64u(sig);
}
// RFC 8291 (aes128gcm)
function encrypt(sub, text) {
  const ua = unb64u(sub.p256dh), auth = unb64u(sub.auth);
  const ec = crypto.createECDH('prime256v1');
  const as = ec.generateKeys();
  const secret = ec.computeSecret(ua);
  const ikm = hmac(hmac(auth, secret), Buffer.concat([Buffer.from('WebPush: info\0'), ua, as, Buffer.from([1])]));
  const salt = crypto.randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01', 'binary')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01', 'binary')).subarray(0, 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([as.length]), as, ct]);
}
async function sendPush(sub, payload, K) {
  const aud = new URL(sub.endpoint).origin;
  const r = await fetch(sub.endpoint, {
    method: 'POST',
    headers: { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high', Authorization: 'vapid t=' + jwt(aud, K) + ', k=' + b64u(K.pub) },
    body: encrypt(sub, JSON.stringify(payload))
  });
  return r.status;
}
const svcH = svc => Object.assign({ apikey: svc, 'content-type': 'application/json' }, svc.startsWith('sb_') ? {} : { Authorization: 'Bearer ' + svc });
async function db(path, svc, opt) {
  const r = await fetch(SB + path, Object.assign({}, opt, { headers: Object.assign(svcH(svc), (opt || {}).headers || {}) }));
  if (!r.ok) throw new Error('db ' + r.status);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
async function userFromToken(auth) {
  const r = await fetch(SB + '/auth/v1/user', { headers: { apikey: ANON, Authorization: auth } });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.id ? u : null;
}

module.exports = async (req, res) => {
  const svc = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!svc) return res.status(503).json({ error: 'off' });
  const K = vapid(svc);
  if (req.method === 'GET') return res.status(200).json({ key: b64u(K.pub) });
  if (req.method !== 'POST') return res.status(405).end();
  try {
    const u = await userFromToken(req.headers.authorization || '');
    if (!u) return res.status(401).json({ error: 'login' });
    let b = req.body || {};
    if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } }
    const to = String(b.to || ''), type = b.type;
    if (!/^[0-9a-f-]{36}$/i.test(to) || to === u.id) return res.status(400).json({ error: 'to' });
    const me = (await db('/rest/v1/profiles?select=nick&id=eq.' + u.id, svc))[0] || {};
    const nick = me.nick || 'Alguém';
    let payload;
    if (type === 'msg') {
      const m = (await db('/rest/v1/messages?select=body,created_at&from_id=eq.' + u.id + '&to_id=eq.' + to + '&order=id.desc&limit=1', svc))[0];
      if (!m || Date.now() - new Date(m.created_at).getTime() > 120000) return res.status(200).json({ sent: 0 });
      payload = { title: nick, body: m.body.slice(0, 140), tag: 'msg-' + u.id, url: '/#chat=' + u.id };
    } else if (type === 'req') {
      const f = await db('/rest/v1/friends?select=user_id&user_id=eq.' + u.id + '&friend_id=eq.' + to, svc);
      if (!f.length) return res.status(200).json({ sent: 0 });
      const back = await db('/rest/v1/friends?select=user_id&user_id=eq.' + to + '&friend_id=eq.' + u.id, svc);
      payload = back.length
        ? { title: 'Pedido aceito 🤝', body: nick + ' aceitou sua amizade. Agora vocês podem conversar.', tag: 'req-' + u.id, url: '/#soc' }
        : { title: 'Pedido de amizade 👋', body: nick + ' quer ser seu amigo no FaceFit.', tag: 'req-' + u.id, url: '/#soc' };
    } else if (type === 'party' || type === 'pstart') {
      const pt = (await db('/rest/v1/parties?select=status,plan&leader=eq.' + u.id + '&guest=eq.' + to + '&status=in.(invite,live)&order=created_at.desc&limit=1', svc))[0];
      if (!pt) return res.status(200).json({ sent: 0 });
      payload = type === 'party'
        ? { title: 'Convite de party 🎮', body: nick + ' te chamou pra treinar junto. Rating e XP divididos!', tag: 'party-' + u.id, url: '/#play' }
        : { title: nick + ' começou o treino 🔥', body: ((pt.plan && pt.plan.label) || 'Treino da party') + '. Entra e começa junto!', tag: 'party-' + u.id, url: '/#play' };
    } else if (type === 'ptreq') {
      // alguém pediu pra treinar com esse personal
      const c = (await db('/rest/v1/saves?select=cid:data->coach->>id&user_id=eq.' + to, svc))[0];
      const q = (await db('/rest/v1/saves?select=rq:data->ptReq&user_id=eq.' + u.id, svc))[0];
      if (!c || !c.cid || !q || !q.rq || q.rq.to !== c.cid) return res.status(200).json({ sent: 0 });
      payload = { title: 'Pedido de aluno 🙋', body: nick + ' quer treinar com você: ' + String(q.rq.msg || '').slice(0, 90), tag: 'ptreq-' + u.id, url: '/#coach' };
    } else if (type === 'ptinv') {
      // personal convidou alguém pelo perfil
      const c = (await db('/rest/v1/saves?select=inv:data->coach->invites,code:data->coach->>inv,cid:data->coach->>id,cn:data->coach->>nome&user_id=eq.' + u.id, svc))[0];
      if (!c || !Array.isArray(c.inv) || !c.inv.includes(to) || !require('./coach.js').invOk(c.code)) return res.status(200).json({ sent: 0 });
      payload = { title: 'Convite de personal 🏋️', body: String(c.cn || nick).slice(0, 30) + ' quer te colocar no time de alunos dele. Toca pra aceitar.', tag: 'ptinv-' + u.id, url: '/#ptjoin=' + String(c.cid || '') };
    } else if (type === 'coach' || type === 'ptlog' || type === 'ptjoin') {
      // personal ↔ aluno: confere no backup que um é mesmo personal do outro
      const coachUid = type === 'ptjoin' ? to : u.id, studUid = type === 'ptjoin' ? u.id : to;
      const c = (await db('/rest/v1/saves?select=cid:data->coach->>id,code:data->coach->>inv,cn:data->coach->>nome&user_id=eq.' + coachUid, svc))[0];
      const s = (await db('/rest/v1/saves?select=mc:data->>myCoach&user_id=eq.' + studUid, svc))[0];
      if (!c || !c.cid || !s || s.mc !== c.cid || !require('./coach.js').invOk(c.code)) return res.status(200).json({ sent: 0 });
      const cn = String(c.cn || 'Seu personal').slice(0, 30);
      payload = type === 'coach' ? { title: cn + ' atualizou seu treino 📋', body: 'Tem treino, meta ou dieta nova do seu personal. Toca pra ver.', tag: 'coach-' + u.id, url: '/#coach' }
        : type === 'ptlog' ? { title: 'Treino registrado pelo seu personal ✅', body: cn + ' marcou seu treino. Já tá no seu perfil.', tag: 'ptlog-' + u.id, url: '/#coach' }
        : { title: 'Aluno novo 🎉', body: nick + ' entrou no seu time de alunos.', tag: 'ptjoin-' + u.id, url: '/#coach' };
    } else return res.status(400).json({ error: 'type' });
    const subs = await db('/rest/v1/push_subs?select=endpoint,p256dh,auth&user_id=eq.' + to, svc);
    let sent = 0;
    await Promise.all(subs.map(async s => {
      try {
        const st = await sendPush(s, payload, K);
        if (st >= 200 && st < 300) sent++;
        else if (st === 404 || st === 410) await db('/rest/v1/push_subs?endpoint=eq.' + encodeURIComponent(s.endpoint), svc, { method: 'DELETE' });
      } catch (e) {}
    }));
    return res.status(200).json({ sent });
  } catch (e) {
    return res.status(500).json({ error: 'geral' });
  }
};

module.exports.helpers = { vapid, sendPush, db };
