// FaceFit: leitura de foto por IA (comida e painel de esteira).
// Precisa da variável ANTHROPIC_API_KEY na Vercel (Settings > Environment Variables).
const SB = 'https://bdszxaogniwbfeotkqmh.supabase.co';
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJkc3p4YW9nbml3YmZlb3RrcW1oIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyNzE4MTQsImV4cCI6MjExMTg0NzgxNH0.JblDy3LoGkqzETRbg3ztEtz93V71lz4tZCQ1B6_RJvw';
const FREE_DAILY = +(process.env.FREE_AI_DAILY || 1); // grátis: leituras de IA por dia
const PREM_DAILY = 60; // Premium: "ilimitado" com trava anti-abuso
const PROMPTS = {
  food: `Você é nutricionista esportivo brasileiro. Analise as fotos e/ou a descrição do usuário.
As fotos podem ser: o prato, a embalagem, o rótulo ou a tabela nutricional, ou o cardápio do restaurante.
Identifique cada alimento e estime a porção em gramas (porções caseiras brasileiras), as calorias e a proteína.
Se houver tabela nutricional, use os valores dela (calcule pela porção da tabela e pela quantidade que a pessoa comeu; se não souber, use 1 porção da tabela).
Se houver cardápio, use os itens que o usuário disse que pediu, ou os que aparecem no prato; use as gramas do cardápio se tiver.
Se o usuário informar gramas ou quantidades na descrição, use esses valores.
Responda SOMENTE com JSON válido, sem texto fora dele, no formato:
{"itens":[{"nome":"Arroz branco","gramas":150,"kcal":190,"prot":4}],"obs":"frase curta opcional"}
Se não houver comida identificável, responda {"itens":[],"obs":"motivo"}.`,
  ex: `Você é personal trainer brasileiro. Um personal vai cadastrar um exercício novo no app. Com o nome e a explicação dele, monte o tutorial curto e escolha a animação mais parecida.
Responda SÓ com JSON: {"nome":"nome curto do exercício (máx 40 letras)","grupo":"Peito|Costas|Perna|Ombro|Bíceps|Tríceps|Core","musculo":"músculo principal em português (ex.: Peitoral superior, Dorsais, Quadríceps, Glúteos, Posterior de coxa, Ombros, Bíceps, Tríceps, Abdômen)","equip":"Barra|Halteres|Máquina|Cabo|Smith|Barra W|Anilha|Peso do corpo|Caneleira|Elástico|Kettlebell","base":"uma destas animações, a de movimento mais parecido: squat, push, crunch, pullup, dip, lunge, legraise, plank, Supino reto, Supino inclinado, Crucifixo / peck deck, Crossover, Puxada frontal, Remada baixa, Remada curvada, Levantamento terra, Agachamento livre, Leg press, Cadeira extensora, Mesa flexora, Stiff, Cadeira abdutora, Panturrilha, Desenvolvimento, Elevação lateral, Rosca direta, Rosca martelo, Tríceps corda, Tríceps testa, Tríceps francês, Abdominal na máquina, Elevação pélvica (hip thrust), Glúteo na polia (coice), Elevação frontal, Encolhimento (trapézio)","passos":["passo 1 curto, em português simples","passo 2","passo 3"],"dica":"1 dica de segurança/execução curta","dificuldade":número de 0.6 (leve, isolado) a 1.6 (pesado, multiarticular)}
Se o texto não for um exercício físico, responda {"erro":"não é exercício"}.`,
  tm: `Leia o painel desta esteira na foto. Extraia: tempo total em minutos (min), distância em km (km),
inclinação em % (inc) e calorias (kcal). Se a distância estiver em milhas, converta para km.
Responda SOMENTE com JSON válido: {"min":30,"km":4.2,"inc":2,"kcal":310}. Use null no que não conseguir ler.`,
  nutri: `Você é um nutricionista esportivo brasileiro, prático e direto. O usuário vai informar quanto falta para bater as metas do dia (calorias e proteína), qual refeição é, e opcionalmente o que tem em casa ou o que não come.
IMPORTANTE: se o usuário disser o que tem em casa, monte as 3 opções USANDO esses ingredientes (pode completar com básicos como sal, óleo, temperos, arroz ou pão). Se ele disser o que não come, nunca use isso. Se não disser nada, sugira refeições boas e comuns. Sugira 3 opções de refeição simples, comuns no Brasil, que caibam no que falta (sem passar muito das calorias) e priorizem bater a proteína.
Responda SOMENTE com JSON válido: {"opcoes":[{"titulo":"Omelete com queijo e pão","itens":[{"nome":"Ovo","gramas":150,"kcal":215,"prot":19}],"dica":"frase curta"}]}.
Não faça recomendações médicas. Se pedirem algo perigoso (jejum extremo, menos de 1000 kcal), sugira algo equilibrado.`,
  plan: `Você é um nutricionista esportivo brasileiro. Monte o cardápio de 7 dias (segunda a domingo) para a pessoa bater as metas diárias informadas de calorias e proteína, com 4 refeições por dia: café da manhã (c), almoço (a), lanche (l) e jantar (j).
Regras: comida brasileira de verdade, comum, barata e fácil de fazer; varie ao longo da semana (não repita o mesmo almoço mais de 2 vezes); inclua frutas, verduras e legumes; nada de besteira (sem refrigerante, doce, fritura, fast food ou salgadinho). Respeite o que a pessoa não come e prefira o que ela gosta. Cada refeição tem de 2 a 4 itens com quantidade caseira (ex.: "3 colheres", "1 concha", "120 g", "2 unid."). A soma de cada dia deve ficar a no máximo 8% da meta de calorias e atingir a meta de proteína. Distribua mais ou menos: café 25%, almoço 35%, lanche 15%, jantar 25%.
Responda SOMENTE com JSON válido e compacto, sem texto fora dele: {"d":[{"c":[["Ovos mexidos","3 ovos",230,19],["Pão francês","1 unid.",135,4]],"a":[...],"l":[...],"j":[...]}]}. "d" tem exatamente 7 dias; cada item é [nome, quantidade, kcal, proteína em gramas] com números inteiros.
Não faça recomendações médicas. Nunca menos de 1200 kcal por dia.`,
  planmeal: `Você é um nutricionista esportivo brasileiro. Sugira UMA refeição saudável, comum no Brasil, barata e fácil, que fique perto das calorias e da proteína informadas e seja diferente do que foi citado. Sem besteira. De 2 a 4 itens com quantidade caseira.
Responda SOMENTE com JSON válido: {"i":[["Frango grelhado","120 g",200,37],["Arroz","4 colheres",145,3]]}, cada item = [nome, quantidade, kcal, proteína em gramas].`
};

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  const key = process.env.ANTHROPIC_API_KEY, gkey = process.env.GEMINI_API_KEY;
  if (!key && !gkey) return res.status(503).json({ error: 'nokey' });
  // só quem tem conta usa a IA, com limite diário por pessoa
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return res.status(401).json({ error: 'login' });
  // voz -> texto (não conta no limite diário; só transcreve)
  {
    let b0 = req.body; if (typeof b0 === 'string') { try { b0 = JSON.parse(b0); } catch (e) { b0 = {}; } }
    if (b0 && b0.mode === 'stt') {
      if (!gkey) return res.status(503).json({ error: 'noaudio' });
      const m = /^data:(audio\/(?:wav|x-wav));base64,(.+)$/.exec(b0.audio || '');
      if (!m || b0.audio.length > 1_600_000) return res.status(400).json({ error: 'audio' });
      try {
        const ur = await fetch(SB + '/auth/v1/user', { headers: { apikey: ANON, Authorization: auth } });
        if (!ur.ok) return res.status(401).json({ error: 'login' });
        const model = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST', headers: { 'x-goog-api-key': gkey, 'content-type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ inline_data: { mime_type: 'audio/wav', data: m[2] } }, { text: (b0.lang === 'en' ? 'Transcribe this audio in English.' : 'Transcreva este áudio em português do Brasil.') + ' Responda SOMENTE com JSON: {"texto":"..."}. Se não houver fala, {"texto":""}.' }] }], generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 300 } })
        });
        const j = await r.json();
        if (!r.ok) return res.status(r.status === 429 ? 429 : 502).json({ error: r.status === 429 ? 'glimit' : 'ai' });
        const out = ((j.candidates || [])[0]?.content?.parts || []).map(x => x.text || '').join('');
        const st = out.indexOf('{'), en = out.lastIndexOf('}');
        return res.status(200).json(JSON.parse(out.slice(st, en + 1)));
      } catch (e) { return res.status(500).json({ error: 'fail' }); }
    }
  }
  try {
    const u = await fetch(SB + '/rest/v1/rpc/use_ai', { method: 'POST', headers: { apikey: ANON, Authorization: auth, 'content-type': 'application/json' }, body: '{}' });
    if (!u.ok) return res.status(401).json({ error: 'login' });
    const n = await u.json();
    req.__n = n;
    let prem = false;
    const svc = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
    if (svc) {
      try {
        const ur = await fetch(SB + '/auth/v1/user', { headers: { apikey: ANON, Authorization: auth } });
        const uu = ur.ok ? await ur.json() : null;
        if (uu && uu.id) {
          req.__uid = uu.id;
          const pr = await fetch(SB + '/rest/v1/profiles?select=premium_until&id=eq.' + uu.id, { headers: Object.assign({ apikey: svc }, svc.startsWith('sb_') ? {} : { Authorization: 'Bearer ' + svc }) });
          const pp = pr.ok ? (await pr.json())[0] : null;
          prem = !!(pp && pp.premium_until && new Date(pp.premium_until) > new Date());
        }
      } catch (e) {}
    }
    req.__prem = prem;
    if (n > (prem ? PREM_DAILY : FREE_DAILY)) return res.status(429).json({ error: prem ? 'limit' : 'free', free: FREE_DAILY });
  } catch (e) { return res.status(500).json({ error: 'fail', detail: 'uso: ' + e.message }); }
  // daqui pra frente, se der erro, devolve a leitura do dia (erro do servidor não conta como uso)
  {
    const svc = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
    const st0 = res.status.bind(res);
    let back = false;
    const refund = async () => {
      if (back || req.__norefund || !svc || !req.__uid || !(req.__n > 0)) return; back = true;
      try {
        const day = new Date().toISOString().slice(0, 10);
        await fetch(SB + '/rest/v1/ai_usage?user_id=eq.' + req.__uid + '&day=eq.' + day + '&n=eq.' + req.__n, { method: 'PATCH', headers: Object.assign({ apikey: svc, 'content-type': 'application/json', Prefer: 'return=minimal' }, svc.startsWith('sb_') ? {} : { Authorization: 'Bearer ' + svc }), body: JSON.stringify({ n: req.__n - 1 }) });
      } catch (e) {}
    };
    res.status = code => { const r = st0(code); if (code >= 400) { const j0 = r.json.bind(r); r.json = async b => { await refund(); return j0(b); }; } return r; };
  }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const { mode, text, lang } = body || {};
  let images = Array.isArray(body && body.images) ? body.images.filter(x => typeof x === 'string').slice(0, 4) : [];
  if (!images.length && body && body.image) images = [body.image];
  const image = images[0];
  const LANGNOTE = lang === 'en' ? '\n\nIMPORTANT: write every "nome" and "obs" in natural American English (e.g. "White rice", "Grilled chicken breast"). Use typical US portions when there is no other reference. Keep the JSON keys exactly as shown.' : '';
  if (!PROMPTS[mode]) return res.status(400).json({ error: 'mode' });
  if ((mode === 'nutri' || mode === 'plan' || mode === 'planmeal') && !req.__prem) return res.status(402).json({ error: 'premium' });
  if (!image && !text) return res.status(400).json({ error: 'empty' });
  if (images.reduce((t, x) => t + x.length, 0) > 4_000_000) return res.status(413).json({ error: 'big' });

  const content = [];
  for (const im of images) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(im);
    if (!m) return res.status(400).json({ error: 'image' });
    content.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
  }
  content.push({ type: 'text', text: PROMPTS[mode] + LANGNOTE + (text ? `\n\nDescrição do usuário: ${String(text).slice(0, mode === 'plan' || mode === 'planmeal' ? 900 : 400)}` : '') });

  const prompt = PROMPTS[mode] + LANGNOTE + (text ? `\n\nDescrição do usuário: ${String(text).slice(0, mode === 'plan' || mode === 'planmeal' ? 900 : 400)}` : '');
  const parse = out => { const t = String(out || '').replace(/```(?:json)?/gi, ''); const s = t.indexOf('{'), e = t.lastIndexOf('}'); if (s < 0 || e < s) throw new Error('parse'); return JSON.parse(t.slice(s, e + 1)); };
  const maxTok = mode === 'plan' ? 8192 : mode === 'nutri' || mode === 'food' ? 6144 : 2048;
  const errs = [];
  let lastErr = null;
  if (gkey) {
    // Google Gemini: tenta o modelo configurado e, se falhar, modelos reserva
    const parts = [];
    for (const im of images) { const m = /^data:(image\/\w+);base64,(.+)$/.exec(im); if (m) parts.push({ inline_data: { mime_type: m[1], data: m[2] } }); }
    parts.push({ text: prompt });
    const models = [...new Set([process.env.GEMINI_MODEL, 'gemini-flash-lite-latest', 'gemini-flash-latest'].filter(Boolean))];
    for (const model of models) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST', headers: { 'x-goog-api-key': gkey, 'content-type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: 'application/json', maxOutputTokens: maxTok, temperature: (mode === 'nutri' || mode === 'plan' || mode === 'planmeal') ? 0.8 : 0.2 } })
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { lastErr = { code: r.status === 429 ? 'glimit' : 'ai', detail: model + ': ' + (j && j.error && j.error.message || r.status) }; console.error('gemini', lastErr.detail); errs.push(lastErr.detail); continue; }
        const c = (j.candidates || [])[0];
        const out = (c && c.content && c.content.parts || []).map(p => p.text || '').join('');
        if (!out) { req.__norefund = true; lastErr = { code: 'ai', detail: model + ': resposta vazia (' + (c && c.finishReason || (j.promptFeedback && j.promptFeedback.blockReason) || 'sem motivo') + ')' }; errs.push(lastErr.detail); continue; }
        try { return res.status(200).json(parse(out)); } catch (e) { req.__norefund = true; lastErr = { code: 'parse', detail: model + ': ' + (c && c.finishReason || 'json inválido') }; errs.push(lastErr.detail); continue; }
      } catch (e) { lastErr = { code: 'fail', detail: model + ': ' + e.message }; errs.push(lastErr.detail); }
    }
    if (!key) return res.status(lastErr && lastErr.code === 'glimit' ? 429 : 502).json({ error: lastErr ? lastErr.code : 'ai', detail: errs.join(' | ').slice(0, 400) || (lastErr && lastErr.detail) });
  }
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: process.env.AI_MODEL || 'claude-haiku-5-5', max_tokens: maxTok, messages: [{ role: 'user', content }] })
    });
    const j = await r.json();
    if (!r.ok) return res.status(502).json({ error: 'ai', detail: 'claude: ' + (j && j.error && j.error.message) + (lastErr ? ' | ' + lastErr.detail : '') });
    const out = (j.content || []).map(c => c.text || '').join('');
    return res.status(200).json(parse(out));
  } catch (e) {
    if (e.message === 'parse') req.__norefund = true;
    return res.status(500).json({ error: e.message === 'parse' ? 'parse' : 'fail', detail: e.message });
  }
};
