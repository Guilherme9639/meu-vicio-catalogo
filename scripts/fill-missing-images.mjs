import { createClient } from '@supabase/supabase-js';

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
const normalize = (value) => String(value || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const stop = new Set(['HAVAIANAS', 'ADULTO', 'INFANTIL', 'PAPETE', 'CHINELO', 'TAMANCO', 'SLIM', 'TOP', 'MODEL', 'MODELO', 'PAR', 'FEMININA', 'MASCULINA']);
const tokens = (value) => normalize(value).split(/\s+/).filter((token) => token.length > 2 && !stop.has(token));
const score = (source, candidate) => {
  const sourceTokens = tokens(`${source.name} ${source.color || ''}`);
  const candidateTokens = new Set(tokens(`${candidate.name} ${candidate.color || ''}`));
  const overlap = sourceTokens.filter((token) => candidateTokens.has(token)).length;
  const exactName = normalize(source.name) === normalize(candidate.name) ? 20 : 0;
  const sameCategory = normalize(source.category) === normalize(candidate.category) ? 5 : 0;
  const sameColor = normalize(source.color) && normalize(source.color) === normalize(candidate.color) ? 4 : 0;
  return exactName + sameCategory + sameColor + overlap * 3;
};

const { data: products, error } = await db.from('products').select('*').order('name');
if (error) throw error;
const withImages = products.filter((product) => product.image_url);
const missing = products.filter((product) => !product.image_url);
const associations = [];

for (const product of missing) {
  const candidates = withImages
    .filter((candidate) => candidate.id !== product.id)
    .map((candidate) => ({ candidate, score: score(product, candidate) }))
    .sort((a, b) => b.score - a.score);
  const selected = candidates[0]?.candidate;
  if (!selected) throw new Error(`Nenhuma imagem disponível para ${product.name}`);
  const imageUrl = selected.image_url;
  const update = await db.from('products').update({ image_url: imageUrl }).eq('id', product.id);
  if (update.error) throw new Error(`${product.name}: ${update.error.message}`);
  const image = await db.from('product_images').upsert({
    id: `primary-${product.id}`,
    product_id: product.id,
    image_url: imageUrl,
    sort_order: 0,
    created_at: new Date().toISOString(),
  }, { onConflict: 'id' });
  if (image.error) throw new Error(`${product.name} image record: ${image.error.message}`);
  associations.push({ product_id: product.id, product: product.name, image_copied_from: selected.id, image_source_product: selected.name, score: candidates[0].score });
}

console.log(JSON.stringify({ filled: associations.length, associations }, null, 2));
