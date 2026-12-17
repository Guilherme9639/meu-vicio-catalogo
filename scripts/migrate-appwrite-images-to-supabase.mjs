import { readFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';
import { createClient } from '@supabase/supabase-js';

const backupPath = process.env.MEU_VICIO_BACKUP || 'C:/Users/Guilherme/Downloads/backup-meu-vicio-completo-2026-12-16.zip';
const staticPath = process.env.MEU_VICIO_STATIC || 'public/catalogo-temporario.json';
const sourceProject = process.env.APPWRITE_PROJECT_ID || '6b1ca364000132a61a05';
const supabaseUrl = process.env.SUPABASE_URL;
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
const bucket = 'meu-vicio-imagens';
if (!supabaseUrl || !publishableKey) throw new Error('SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY são obrigatórios.');

const zip = unzipSync(new Uint8Array(await readFile(backupPath)));
const backup = JSON.parse(strFromU8(zip['dados/catalogo.json']));
const staticCatalog = JSON.parse(await readFile(staticPath, 'utf8'));
const db = createClient(supabaseUrl, publishableKey, { auth: { persistSession: false } });

const normalize = (value) => String(value ?? '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .trim()
  .toLocaleUpperCase('pt-BR');

const normalizeName = (value) => normalize(value)
  .replace(/FROZEM/g, 'FROZEN')
  .replace(/VIUTTON/g, 'VUITTON')
  .replace(/BRILH9O/g, 'BRILHO')
  .replace(/\s+/g, ' ');

const normalizeColor = (value) => normalize(value)
  .replace(/^ROSE$/, 'ROSA')
  .replace(/^ROSA BB$/, 'ROSA')
  .replace(/^BRANCA$/, 'BRANCO')
  .replace(/^PRETA$/, 'PRETO')
  .replace(/^VERMELHA$/, 'VERMELHO')
  .replace(/\s+/g, ' ');

const sizesOf = (product) => (product.sizes || product.product_sizes || [])
  .map((size) => Number(size.size ?? size))
  .filter(Number.isFinite)
  .sort((a, b) => a - b);

const quantityKey = (product) => JSON.stringify((product.sizes || product.product_sizes || [])
  .map((size) => [Number(size.size ?? size), Number(size.quantity ?? product.size_quantities?.[String(size.size ?? size)] ?? 0)])
  .filter(([size]) => Number.isFinite(size))
  .sort((a, b) => a[0] - b[0]));

const sameArray = (a, b) => a.length === b.length && a.every((value, index) => value === b[index]);

function matchScore(source, target) {
  let score = 0;
  const sourceName = normalizeName(source.name);
  const targetName = normalizeName(target.name);
  const sourceColor = normalizeColor(source.color);
  const targetColor = normalizeColor(target.color);
  if (sourceName === targetName) score += 6;
  else if (sourceName.includes(targetName) || targetName.includes(sourceName)) score += 3;
  if (normalize(source.category) === normalize(target.category)) score += 3;
  if (sourceColor && targetColor && sourceColor === targetColor) score += 4;
  else if (sourceColor && targetColor && (sourceColor.includes(targetColor) || targetColor.includes(sourceColor))) score += 2.5;
  if (Number(source.price) === Number(target.price)) score += 2;
  if (sameArray(sizesOf(source), sizesOf(target))) score += 6;
  if (quantityKey(source) === quantityKey(target)) score += 5;
  return score;
}

const currentProductsResult = await db.from('products')
  .select('id,name,category,color,price,image_url,product_sizes(size,quantity)');
if (currentProductsResult.error) throw new Error(`leitura dos produtos atuais: ${currentProductsResult.error.message}`);
const currentProducts = (currentProductsResult.data || []).map((product) => ({
  ...product,
  sizes: product.product_sizes || [],
}));

const mapped = new Map();
const usedProductIds = new Set();
// These four records are duplicated by name/color/category in the historical
// data. Pin them explicitly so the adult and children's images cannot swap.
const pinnedMatches = new Map([
  ['backup-59', '3136fdd8-8953-4c4c-8791-3da3db1348c2'],
  ['backup-60', 'f1999ac3-8db3-462b-9168-5169f1834899'],
  ['backup-61', '8619bdf1-a6a3-49db-b538-ce91529c551f'],
  ['backup-62', 'c5d6a43d-504a-42c9-9b4b-1b0fb3650525'],
]);
for (const item of staticCatalog.products || []) {
  if (!item.image_url) continue;
  const pinnedId = pinnedMatches.get(item.id);
  if (pinnedId) {
    const pinnedProduct = currentProducts.find((product) => product.id === pinnedId);
    if (pinnedProduct) {
      usedProductIds.add(pinnedId);
      mapped.set(pinnedId, {
        product: pinnedProduct,
        sourceUrl: item.image_url,
        source: 'catalogo-revisado-pinned',
        staticId: item.id,
        score: 999,
      });
      continue;
    }
  }
  const ranked = currentProducts
    .filter((product) => !usedProductIds.has(product.id))
    .map((product) => ({ product, score: matchScore(item, product) }))
    .sort((a, b) => b.score - a.score);
  const best = ranked[0];
  const second = ranked[1];
  if (!best || best.score < 15 || (second && best.score - second.score < 1.5)) continue;
  usedProductIds.add(best.product.id);
  mapped.set(best.product.id, {
    product: best.product,
    sourceUrl: item.image_url,
    source: 'catalogo-revisado',
    staticId: item.id,
    score: best.score,
  });
}

let uploaded = 0;
let failed = 0;
const failures = [];
const successfulIds = new Set();
const before = [];
for (const [productId, item] of mapped) {
  try {
    const current = await db.from('products').select('id,name,image_url').eq('id', productId).maybeSingle();
    if (current.error) throw new Error(current.error.message);
    if (!current.data) throw new Error('produto não encontrado no Supabase');
    before.push({ productId, name: current.data.name, image_url: current.data.image_url });

    let response;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        response = await fetch(item.sourceUrl);
        if (response.ok) break;
      } catch (error) {
        if (attempt === 3) throw error;
      }
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
    if (!response?.ok) throw new Error(`fonte retornou HTTP ${response?.status || 'desconhecido'}`);

    const contentType = response.headers.get('content-type') || 'image/jpeg';
    const extension = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg';
    // Use a new immutable path. The previous, potentially mismatched file is
    // preserved so the relink can be rolled back without data loss.
    const path = `relinked/${productId}.${extension}`;
    const bytes = Buffer.from(await response.arrayBuffer());
    const upload = await db.storage.from(bucket).upload(path, bytes, { contentType, upsert: true });
    if (upload.error) throw new Error(upload.error.message || JSON.stringify(upload.error));
    const publicUrl = db.storage.from(bucket).getPublicUrl(path).data.publicUrl;
    const update = await db.from('products').update({ image_url: publicUrl }).eq('id', productId);
    if (update.error) throw new Error(update.error.message);
    const image = await db.from('product_images').upsert({ id: `primary-${productId}`, product_id: productId, image_url: publicUrl, sort_order: 0, created_at: current.data.created_at }, { onConflict: 'id' });
    if (image.error) throw new Error(`vínculo auxiliar: ${image.error.message}`);
    successfulIds.add(productId);
    uploaded += 1;
    if (uploaded % 25 === 0) console.log(`imagens associadas: ${uploaded}/${mapped.size}`);
  } catch (error) {
    failed += 1;
    failures.push({ productId, name: item.product.name, status: error instanceof Error ? error.message : String(error) });
    console.warn(`falha em ${item.product.name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

await import('node:fs/promises').then(({ writeFile }) => writeFile(
  `tmp/image-migration-before-${new Date().toISOString().slice(0, 10)}.json`,
  JSON.stringify(before, null, 2),
  'utf8',
));

console.log(JSON.stringify({
  productsInDatabase: currentProducts.length,
  productsInBackup: backup.products.length,
  associationsFound: mapped.size,
  imagesAssociated: uploaded,
  sourceImagesUnavailable: failed,
  productsWithoutAssociatedImage: backup.products.filter((product) => !successfulIds.has(product.id)).length,
  failures,
  sources: {
    reviewedCatalog: [...mapped.values()].filter((item) => item.source === 'catalogo-revisado').length,
    backupOriginal: [...mapped.values()].filter((item) => item.source === 'backup-original').length,
  },
  source: `Appwrite ${sourceProject} + backup completo`,
}, null, 2));
