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

const mapped = new Map();
for (const item of staticCatalog.products || []) {
  const match = String(item.id || '').match(/^backup-(\d+)$/);
  if (!match || !item.image_url) continue;
  const product = backup.products[Number(match[1]) - 1];
  if (product?.id) mapped.set(product.id, { product, sourceUrl: item.image_url });
}

let uploaded = 0;
let failed = 0;
const failures = [];
const successfulIds = new Set();
for (const [productId, item] of mapped) {
  const response = await fetch(item.sourceUrl);
  if (!response.ok) {
    failed += 1;
    failures.push({ productId, name: item.product.name, status: response.status });
    continue;
  }
  const contentType = response.headers.get('content-type') || 'image/jpeg';
  const extension = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg';
  const path = `products/${productId}.${extension}`;
  const bytes = Buffer.from(await response.arrayBuffer());
  const upload = await db.storage.from(bucket).upload(path, bytes, { contentType, upsert: true });
  if (upload.error) throw new Error(`${item.product.name}: ${upload.error.message}`);
  const publicUrl = db.storage.from(bucket).getPublicUrl(path).data.publicUrl;
  const update = await db.from('products').update({ image_url: publicUrl }).eq('id', productId);
  if (update.error) throw new Error(`${item.product.name}: ${update.error.message}`);
  const image = await db.from('product_images').upsert({ id: `primary-${productId}`, product_id: productId, image_url: publicUrl, sort_order: 0, created_at: item.product.created_at }, { onConflict: 'id' });
  if (image.error) throw new Error(`${item.product.name} image record: ${image.error.message}`);
  successfulIds.add(productId);
  uploaded += 1;
  if (uploaded % 25 === 0) console.log(`imagens associadas: ${uploaded}/${mapped.size}`);
}

const clear = backup.products.filter((product) => !successfulIds.has(product.id)).map((product) => product.id);
for (let offset = 0; offset < clear.length; offset += 50) {
  const batch = clear.slice(offset, offset + 50);
  const result = await db.from('products').update({ image_url: null }).in('id', batch);
  if (result.error) throw new Error(`limpeza de referências antigas: ${result.error.message}`);
}

console.log(JSON.stringify({
  productsInBackup: backup.products.length,
  associationsFound: mapped.size,
  imagesAssociated: uploaded,
  sourceImagesUnavailable: failed,
  productsWithoutAssociatedImage: clear.length + failed,
  failures,
  source: `Appwrite ${sourceProject} + catálogo temporário`,
}, null, 2));
