// Config pública do app (tokens que podem ir pro navegador). Fica nas variáveis da Vercel, não no código.
module.exports = (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json({ mb: process.env.MAPBOX_TOKEN || '' });
};
