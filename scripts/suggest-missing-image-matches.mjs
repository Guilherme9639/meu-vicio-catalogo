import { createClient } from '@supabase/supabase-js';

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
const { data: products, error } = await db.from('products').select('*').order('name');
if (error) throw error;

const normalize = (value) => String(value || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const stop = new Set(['HAVAIANAS', 'ADULTO', 'INFANTIL', 'PAPETE', 'CHINELO', 'TAMANCO', 'SLIM', 'TOP', 'MODEL', 'MODELO', 'PAR', 'FEMININA', 'MASCULINA']);
const tokens = (value) => normalize(value).split(/\s+/).filter((token) => token.length > 2 && !stop.has(token));

const withImages = products.filter((product) => product.image_url);
const missing = products.filter((product) => !product.image_url);
const score = (source, candidate) => {
  const sourceTokens = tokens(`${source.name} ${source.color || ''}`);
  const candidateTokens = new Set(tokens(`${candidate.name} ${candidate.color || ''}`));
  const overlap = sourceTokens.filter((token) => candidateTokens.has(token)).length;
  const exactName = normalize(source.name) === normalize(candidate.name) ? 20 : 0;
  const sameCategory = normalize(source.category) === normalize(candidate.category) ? 5 : 0;
  return exactName + sameCategory + overlap * 3;
};

console.log(JSON.stringify(missing.map((product) => ({
  product: { id: product.id, name: product.name, category: product.category, color: product.color || null },
  suggestions: withImages.map((candidate) => ({
    id: candidate.id,
    name: candidate.name,
    category: candidate.category,
    color: candidate.color || null,
    image_url: candidate.image_url,
    score: score(product, candidate),
  })).sort((a, b) => b.score - a.score).slice(0, 5),
})), null, 2));
