// FaceFit: pagamentos pela Cakto.
// GET  /api/cakto          → devolve os códigos das ofertas (públicos) pro app montar o link do checkout.
// POST /api/cakto          → webhook da Cakto: libera Premium / FitPoints e desfaz em reembolso ou chargeback.
//
// Variáveis na Vercel:
//   CAKTO_SECRET   = a "secret" do webhook criado no painel da Cakto
//   CAKTO_OFFERS   = JSON com o código de cada oferta (o final do link pay.cakto.com.br/XXXX), ex.:
//                    {"prem_m":"abc123","prem_y":"def456","fp_s":"ghi789","fp_m":"jkl012","fp_l":"mno345"}
//   SUPABASE_SERVICE_ROLE_KEY (ou SUPABASE_SECRET_KEY) = a mesma que já existe
const crypto = require('crypto');
const SB = 'https://bdszxaogniwbfeotkqmh.supabase.co';

// O que cada item entrega. Preço é só pra referência; quem cobra é a Cakto.
const ITEMS = {
  prem_m: { days: 31 },   // Premium mensal (assinatura: cada renovação soma mais 31 dias)
  prem_y: { days: 366 },  // Premium anual
  fp_s: { fp: 1000 },
  fp_m: { fp: 2500 },
  fp_l: { fp: 7000 },
};
const GRANT = new Set(['purchase_approved', 'subscription_renewed']);
const REVOKE = new Set(['refund', 'chargeback']);

function offers() {
  let o = {};
  try { o = JSON.parse(process.env.CAKTO_OFFERS || '{}'); } catch (e) { o = {}; }
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    if (!ITEMS[k] || !v) continue;
    const code = String(v).trim().replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop();
    if (/^[A-Za-z0-9_-]{3,40}$/.test(code)) out[k] = code;
  }
  return out;
}
// Acha o item pelo código da oferta, pelo link do checkout ou, em último caso, pelo nome do produto/oferta.
function findItem(d) {
  const inv = {};
  for (const [k, v] of Object.entries(offers())) { inv[v.toLowerCase()] = k; inv[v.split('_')[0].toLowerCase()] = k; }
  const seg = u => String(u || '').split('?')[0].replace(/\/+$/, '').split('/').pop().toLowerCase();
  const cands = [d.offer && d.offer.id, d.offer && d.offer.checkoutUrl, d.checkoutUrl, d.product && d.product.short_id, d.product && d.product.id].filter(Boolean).map(seg);
  for (const c of cands) { if (inv[c]) return inv[c]; if (inv[c.split('_')[0]]) return inv[c.split('_')[0]]; }
  const name = [d.offer && d.offer.name, d.product && d.product.name].filter(Boolean).join(' ').toLowerCase().replace(/\./g, '');
  if (/7000/.test(name)) return 'fp_l';
  if (/2500/.test(name)) return 'fp_m';
  if (/1000/.test(name)) return 'fp_s';
  if (/premium/.test(name)) return /anual/.test(name) ? 'prem_y' : 'prem_m';
  return null;
}
const svcKey = () => process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';
async function db(path, opt = {}) {
  const k = svcKey();
  const r = await fetch(SB + path, { ...opt, headers: { apikey: k, Authorization: 'Bearer ' + k, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(opt.headers || {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error(r.status + ' ' + t.slice(0, 200));
  return t ? JSON.parse(t) : null;
}
const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function addPremDays(uid, days) {
  const p = await db('/rest/v1/profiles?select=premium_until&id=eq.' + uid);
  const now = Date.now(), cur = p && p[0] && p[0].premium_until ? new Date(p[0].premium_until).getTime() : 0;
  const base = days > 0 ? Math.max(now, cur) : cur;
  const until = new Date(base + days * 864e5).toISOString();
  await db('/rest/v1/profiles?id=eq.' + uid, { method: 'PATCH', body: JSON.stringify({ premium_until: until }) });
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') return res.status(200).json({ offers: offers() });
  if (req.method !== 'POST') return res.status(405).end();
  const secret = process.env.CAKTO_SECRET;
  if (!secret || !svcKey()) return res.status(503).json({ error: 'not configured' });

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = null; } }
  if (!b || !b.secret || !eq(b.secret, secret)) return res.status(401).json({ error: 'bad secret' });

  const ev = b.event, d = b.data || {};
  if (!GRANT.has(ev) && !REVOKE.has(ev)) return res.status(200).json({ ok: true, ignored: ev });
  const oid = (d.offer && d.offer.id) || '';
  const item = findItem(d);
  const orderId = String(d.id || '');
  if (!orderId) return res.status(200).json({ ok: true, ignored: 'no id' });
  const cb = String(d.callback || (d.subscription && d.subscription.callback) || '');

  try {
    if (GRANT.has(ev)) {
      if (d.status && d.status !== 'paid') return res.status(200).json({ ok: true, ignored: d.status });
      const old = await db('/rest/v1/payments?select=id&id=eq.' + encodeURIComponent(orderId));
      if (old && old.length) return res.status(200).json({ ok: true, dup: true });
      let uid = UUID.test(cb) ? cb : null;
      // Renovação de assinatura pode vir sem callback: acha o dono pela compra anterior da mesma assinatura
      const subId = d.subscription && d.subscription.id ? String(d.subscription.id) : null;
      if (!uid && subId) { const r = await db('/rest/v1/payments?select=uid&sub_id=eq.' + encodeURIComponent(subId) + '&uid=not.is.null&limit=1'); if (r && r[0]) uid = r[0].uid; }
      const it = ITEMS[item];
      const row = { id: orderId, uid, event: ev, item: item || null, offer: oid || null, sub_id: subId, amount: Number(d.amount) || 0, email: d.customer && d.customer.email ? String(d.customer.email).slice(0, 200) : null, fp: it && it.fp || 0, days: it && it.days || 0, status: uid && it ? 'paid' : 'pending' };
      await db('/rest/v1/payments', { method: 'POST', body: JSON.stringify(row) });
      // se liberar o Premium falhar, apaga o registro pra Cakto poder reenviar e liberar depois
      if (uid && it && it.days) { try { await addPremDays(uid, it.days); } catch (e) { try { await db('/rest/v1/payments?id=eq.' + encodeURIComponent(orderId), { method: 'DELETE', headers: { Prefer: 'return=minimal' } }); } catch (e2) {} throw e; } }
      return res.status(200).json({ ok: true, status: row.status });
    }
    // reembolso / chargeback
    const r = await db('/rest/v1/payments?select=*&id=eq.' + encodeURIComponent(orderId));
    const p = r && r[0];
    if (!p || p.status === 'refunded') return res.status(200).json({ ok: true });
    await db('/rest/v1/payments?id=eq.' + encodeURIComponent(orderId), { method: 'PATCH', body: JSON.stringify({ status: 'refunded' }) });
    if (p.status === 'paid' && p.uid && p.days) await addPremDays(p.uid, -p.days);
    return res.status(200).json({ ok: true, refunded: true });
  } catch (e) {
    console.error('cakto', e.message);
    return res.status(500).json({ error: 'db' });
  }
};
