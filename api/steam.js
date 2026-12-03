// FaceFit: vincular conta da Steam (login oficial da Steam via OpenID 2.0).
// Variáveis na Vercel: SUPABASE_SERVICE_ROLE_KEY (obrigatória) e STEAM_API_KEY (nome e foto da Steam).
const crypto = require('crypto');
const SB = 'https://bdszxaogniwbfeotkqmh.supabase.co';
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJkc3p4YW9nbml3YmZlb3RrcW1oIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyNzE4MTQsImV4cCI6MjExMTg0NzgxNH0.JblDy3LoGkqzETRbg3ztEtz93V71lz4tZCQ1B6_RJvw';
const OPENID = 'https://steamcommunity.com/openid/login';

const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sign = (data, key) => b64u(crypto.createHmac('sha256', key).update(data).digest());
const origin = req => 'https://' + (req.headers['x-forwarded-host'] || req.headers.host);

async function userFromToken(auth) {
  const r = await fetch(SB + '/auth/v1/user', { headers: { apikey: ANON, Authorization: auth } });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.id ? u : null;
}
async function patchProfile(uid, body, svc) {
  const r = await fetch(SB + '/rest/v1/profiles?id=eq.' + uid, {
    method: 'PATCH',
    headers: Object.assign({ apikey: svc, 'content-type': 'application/json', Prefer: 'return=minimal' }, svc.startsWith('sb_') ? {} : { Authorization: 'Bearer ' + svc }),
    body: JSON.stringify(body)
  });
  if (!r.ok) throw new Error('db ' + r.status + ' ' + (await r.text()));
}

module.exports = async (req, res) => {
  const svc = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  const action = (req.query && req.query.action) || '';
  const back = (q) => { res.statusCode = 302; res.setHeader('Location', origin(req) + '/#steam=' + q); res.end(); };
  if (!svc) return action === 'cb' ? back('off') : res.status(503).json({ error: 'nosteam' });

  try {
    // 1) app pede o link de login (com o token do usuário)
    if (action === 'start') {
      const u = await userFromToken(req.headers.authorization || '');
      if (!u) return res.status(401).json({ error: 'login' });
      const payload = b64u(JSON.stringify({ u: u.id, e: Date.now() + 10 * 60 * 1000 }));
      const state = payload + '.' + sign(payload, svc);
      const ret = origin(req) + '/api/steam?action=cb&state=' + encodeURIComponent(state);
      const q = new URLSearchParams({
        'openid.ns': 'http://specs.openid.net/auth/2.0',
        'openid.mode': 'checkid_setup',
        'openid.return_to': ret,
        'openid.realm': origin(req),
        'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
        'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select'
      });
      return res.status(200).json({ url: OPENID + '?' + q.toString() });
    }

    // 2) Steam devolve a pessoa pra cá
    if (action === 'cb') {
      const q = req.query;
      const [payload, sig] = String(q.state || '').split('.');
      if (!payload || sign(payload, svc) !== sig) return back('erro-assinatura');
      const st = JSON.parse(Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
      if (Date.now() > st.e) return back('expirou');
      if (!String(q['openid.return_to'] || '').startsWith(origin(req) + '/api/steam')) return back('erro-retorno');
      // confirma com a própria Steam que o login é verdadeiro
      const p = new URLSearchParams();
      for (const k of Object.keys(q)) if (k.startsWith('openid.')) p.set(k, q[k]);
      p.set('openid.mode', 'check_authentication');
      const v = await (await fetch(OPENID, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: p.toString() })).text();
      if (!/is_valid\s*:\s*true/.test(v)) return back('erro-steam');
      const m = String(q['openid.claimed_id'] || '').match(/^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/);
      if (!m) return back('erro-id');
      const sid = m[1];
      let name = null, avatar = null, url = 'https://steamcommunity.com/profiles/' + sid;
      if (process.env.STEAM_API_KEY) {
        try {
          const j = await (await fetch('https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key=' + process.env.STEAM_API_KEY + '&steamids=' + sid)).json();
          const pl = j && j.response && j.response.players && j.response.players[0];
          if (pl) { name = pl.personaname || null; avatar = pl.avatarmedium || null; url = pl.profileurl || url; }
        } catch (e) {}
      }
      try { await patchProfile(st.u, { steam_id: sid, steam_name: name, steam_avatar: avatar, steam_url: url }, svc); } catch (e) { console.error(e.message); return back('erro-banco-' + ((String(e.message).match(/db (\d+)/) || [])[1] || 'x')); }
      return back('ok');
    }

    // 3) desvincular
    if (action === 'unlink' && req.method === 'POST') {
      const u = await userFromToken(req.headers.authorization || '');
      if (!u) return res.status(401).json({ error: 'login' });
      await patchProfile(u.id, { steam_id: null, steam_name: null, steam_avatar: null, steam_url: null }, svc);
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: 'action' });
  } catch (e) {
    console.error(e && e.message); return action === 'cb' ? back('erro-geral') : res.status(500).json({ error: 'fail' });
  }
};
