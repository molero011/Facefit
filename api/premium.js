// FaceFit Premium: teste grátis de 7 dias (uma vez por conta).
// Usa SUPABASE_SERVICE_ROLE_KEY (ou SUPABASE_SECRET_KEY) da Vercel. Só o servidor altera premium_until.
const SB = 'https://bdszxaogniwbfeotkqmh.supabase.co';
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJkc3p4YW9nbml3YmZlb3RrcW1oIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyNzE4MTQsImV4cCI6MjExMTg0NzgxNH0.JblDy3LoGkqzETRbg3ztEtz93V71lz4tZCQ1B6_RJvw';
const TRIAL_DAYS = 7;
const svcH = svc => Object.assign({ apikey: svc, 'content-type': 'application/json' }, svc.startsWith('sb_') ? {} : { Authorization: 'Bearer ' + svc });
module.exports = async (req, res) => {
  const svc = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!svc) return res.status(503).json({ error: 'off' });
  if (req.method !== 'POST') return res.status(405).end();
  try {
    const ur = await fetch(SB + '/auth/v1/user', { headers: { apikey: ANON, Authorization: req.headers.authorization || '' } });
    if (!ur.ok) return res.status(401).json({ error: 'login' });
    const u = await ur.json();
    const pr = await fetch(SB + '/rest/v1/profiles?select=premium_until,trial_used&id=eq.' + u.id, { headers: svcH(svc) });
    if (!pr.ok) return res.status(500).json({ error: 'db' });
    const p = (await pr.json())[0];
    if (!p) return res.status(404).json({ error: 'perfil' });
    if (p.trial_used) return res.status(409).json({ error: 'usado', premium_until: p.premium_until });
    const base = p.premium_until && new Date(p.premium_until) > new Date() ? new Date(p.premium_until) : new Date();
    const until = new Date(base.getTime() + TRIAL_DAYS * 864e5).toISOString();
    const up = await fetch(SB + '/rest/v1/profiles?id=eq.' + u.id, { method: 'PATCH', headers: Object.assign(svcH(svc), { Prefer: 'return=minimal' }), body: JSON.stringify({ premium_until: until, trial_used: true }) });
    if (!up.ok) return res.status(500).json({ error: 'db' });
    return res.status(200).json({ premium_until: until });
  } catch (e) { return res.status(500).json({ error: 'geral' }); }
};
