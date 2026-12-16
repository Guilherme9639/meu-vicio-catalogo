import { readFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';
import { createClient } from '@supabase/supabase-js';

const backupPath = process.env.MEU_VICIO_BACKUP || 'C:/Users/Guilherme/Downloads/backup-meu-vicio-completo-2026-12-16.zip';
const supabaseUrl = process.env.SUPABASE_URL;
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
const bucket = 'meu-vicio-imagens';
if (!supabaseUrl || !publishableKey) throw new Error('SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY são obrigatórios.');

const zip = unzipSync(new Uint8Array(await readFile(backupPath)));
const backup = JSON.parse(strFromU8(zip['dados/catalogo.json']));
const client = createClient(supabaseUrl, publishableKey, { auth: { persistSession: false } });

async function upsert(table, rows, onConflict = 'id') {
  if (!rows.length) return;
  for (let offset = 0; offset < rows.length; offset += 50) {
    const batch = rows.slice(offset, offset + 50);
    const { error } = await client.from(table).upsert(batch, { onConflict });
    if (error) throw new Error(`${table} (${offset + 1}-${offset + batch.length}): ${error.message}`);
  }
}

const products = (backup.products || []).map(({ product_sizes, ...product }) => product);
const productSizes = (backup.products || []).flatMap((product) => product.product_sizes || []);
const orders = backup.orders || [];
const orderItems = orders.flatMap((order) => order.order_items || []);
const cleanOrders = orders.map(({ order_items, ...order }) => order);
const loyaltyCards = backup.loyaltyCards || [];
const loyaltyPurchases = loyaltyCards.flatMap((card) => card.loyalty_purchases || []);
const cleanCards = loyaltyCards.map(({ loyalty_purchases, ...card }) => card);
const storeSettings = Array.isArray(backup.store) ? backup.store : (backup.store ? [backup.store] : []);

await upsert('categories', backup.categories || []);
await upsert('category_sizes', backup.categorySizes || []);
await upsert('products', products);
await upsert('product_sizes', productSizes);
await upsert('orders', cleanOrders);
await upsert('order_items', orderItems);
await upsert('loyalty_cards', cleanCards);
await upsert('loyalty_purchases', loyaltyPurchases);
await upsert('store_settings', storeSettings);
await upsert('stock_movements', backup.stockMovements || []);
await upsert('profiles', backup.profiles || []);
await upsert('activity_logs', backup.activityLogs || []);
const storageRows = [...new Map((backup.storageFiles || []).map((file) => [file.path, {
  path: file.path,
  size: file.size,
  content_type: file.contentType,
}])).values()];
await upsert('storage_files', storageRows, 'path');
await upsert('image_references', (backup.imageReferences || []).map((row) => ({ product_id: row.productId, image_url: row.imageUrl })), 'product_id');

let uploaded = 0;
let failed = 0;
for (const entry of backup.storageFiles || []) {
  const zipPath = `imagens/${entry.path}`;
  const bytes = zip[zipPath];
  if (!bytes) { failed += 1; continue; }
  const { error } = await client.storage.from(bucket).upload(entry.path, Buffer.from(bytes), {
    contentType: entry.contentType || 'application/octet-stream',
    upsert: true,
  });
  if (error) throw new Error(`imagem ${entry.path}: ${error.message}`);
  uploaded += 1;
  if (uploaded % 25 === 0) console.log(`imagens: ${uploaded}/${backup.storageFiles.length}`);
}

console.log(JSON.stringify({
  products: products.length,
  productSizes: productSizes.length,
  categories: backup.categories?.length || 0,
  categorySizes: backup.categorySizes?.length || 0,
  orders: cleanOrders.length,
  orderItems: orderItems.length,
  loyaltyCards: cleanCards.length,
  loyaltyPurchases: loyaltyPurchases.length,
  stockMovements: backup.stockMovements?.length || 0,
  activityLogs: backup.activityLogs?.length || 0,
  imagesUploaded: uploaded,
  imagesWithoutZipEntry: failed,
  imageAssociationNote: 'As referências antigas foram preservadas; a associação definitiva depende do cruzamento dos nomes/IDs das imagens.',
}, null, 2));
