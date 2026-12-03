// FaceFit: leitura de foto por IA (comida e painel de esteira).
// Precisa da variável ANTHROPIC_API_KEY na Vercel (Settings > Environment Variables).
const PROMPTS = {
  food: `Você é nutricionista esportivo brasileiro. Analise a foto do prato e/ou a descrição do usuário.
Identifique cada alimento e estime a porção em gramas (porções caseiras brasileiras), as calorias e a proteína.
Se o usuário informar gramas ou quantidades na descrição, use esses valores.
Responda SOMENTE com JSON válido, sem texto fora dele, no formato:
{"itens":[{"nome":"Arroz branco","gramas":150,"kcal":190,"prot":4}],"obs":"frase curta opcional"}
Se não houver comida identificável, responda {"itens":[],"obs":"motivo"}.`,
  tm: `Leia o painel desta esteira na foto. Extraia: tempo total em minutos (min), distância em km (km),
inclinação em % (inc) e calorias (kcal). Se a distância estiver em milhas, converta para km.
Responda SOMENTE com JSON válido: {"min":30,"km":4.2,"inc":2,"kcal":310}. Use null no que não conseguir ler.`
};

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  const key = process.env.ANTHROPIC_API_KEY, gkey = process.env.GEMINI_API_KEY;
  if (!key && !gkey) return res.status(503).json({ error: 'nokey' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const { mode, image, text } = body || {};
  if (!PROMPTS[mode]) return res.status(400).json({ error: 'mode' });
  if (!image && !text) return res.status(400).json({ error: 'empty' });
  if (image && image.length > 3_000_000) return res.status(413).json({ error: 'big' });

  const content = [];
  if (image) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(image);
    if (!m) return res.status(400).json({ error: 'image' });
    content.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
  }
  content.push({ type: 'text', text: PROMPTS[mode] + (text ? `\n\nDescrição do usuário: ${String(text).slice(0, 400)}` : '') });

  const prompt = PROMPTS[mode] + (text ? `\n\nDescrição do usuário: ${String(text).slice(0, 400)}` : '');
  const parse = out => { const s = out.indexOf('{'), e = out.lastIndexOf('}'); return JSON.parse(out.slice(s, e + 1)); };
  if (gkey) {
    // Google Gemini (tem plano grátis no Google AI Studio)
    try {
      const parts = [];
      if (image) { const m = /^data:(image\/\w+);base64,(.+)$/.exec(image); parts.push({ inline_data: { mime_type: m[1], data: m[2] } }); }
      parts.push({ text: prompt });
      const model = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', headers: { 'x-goog-api-key': gkey, 'content-type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 800 } })
      });
      const j = await r.json();
      if (!r.ok) return res.status(r.status === 429 ? 429 : 502).json({ error: r.status === 429 ? 'limit' : 'ai', detail: j && j.error && j.error.message });
      const out = ((j.candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join('');
      return res.status(200).json(parse(out));
    } catch (e) { return res.status(500).json({ error: 'fail' }); }
  }
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: process.env.AI_MODEL || 'claude-haiku-5-5', max_tokens: 800, messages: [{ role: 'user', content }] })
    });
    const j = await r.json();
    if (!r.ok) return res.status(502).json({ error: 'ai', detail: j && j.error && j.error.message });
    const out = (j.content || []).map(c => c.text || '').join('');
    const s = out.indexOf('{'), e = out.lastIndexOf('}');
    const data = JSON.parse(out.slice(s, e + 1));
    return res.status(200).json(data);
  } catch (e) {
    return res.status(500).json({ error: 'fail' });
  }
};
