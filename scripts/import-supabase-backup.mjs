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
const records = backup.records || backup;
const categories = records.categories || backup.categories || [];
const categorySizes = records.category_sizes || backup.categorySizes || [];
const rawProducts = records.products || backup.products || [];
const rawOrders = records.orders || backup.orders || [];
const rawLoyaltyCards = records.loyalty_cards || backup.loyaltyCards || [];
const storeSettings = records.store_settings || (Array.isArray(backup.store) ? backup.store : (backup.store ? [backup.store] : []));
const stockMovements = records.stock_movements || backup.stockMovements || [];
const activityLogs = records.activity_logs || backup.activityLogs || [];
const profiles = records.profiles || backup.profiles || [];
const storageFiles = records.storage_files || backup.storageFiles || [];
const imageReferences = backup.imageReferences || rawProducts.map((product) => ({ productId: product.id, imageUrl: product.image_url || null }));
const rawProductImages = records.product_images || backup.productImages || [];

async function upsert(table, rows, onConflict = 'id') {
  if (!rows.length) return;
  for (let offset = 0; offset < rows.length; offset += 50) {
    const batch = rows.slice(offset, offset + 50);
    const { error } = await client.from(table).upsert(batch, { onConflict });
    if (error) throw new Error(`${table} (${offset + 1}-${offset + batch.length}): ${error.message}`);
  }
}

const products = rawProducts.map(({ product_sizes, ...product }) => product);
const productSizes = records.product_sizes || rawProducts.flatMap((product) => product.product_sizes || []);
const orders = rawOrders;
const orderItems = records.order_items || orders.flatMap((order) => order.order_items || []);
const cleanOrders = orders.map(({ order_items, ...order }) => order);
const loyaltyCards = rawLoyaltyCards;
const loyaltyPurchases = records.loyalty_purchases || loyaltyCards.flatMap((card) => card.loyalty_purchases || []);
const cleanCards = loyaltyCards.map(({ loyalty_purchases, ...card }) => card);

await upsert('categories', categories);
await upsert('category_sizes', categorySizes);
await upsert('products', products);
await upsert('product_sizes', productSizes);
await upsert('orders', cleanOrders);
await upsert('order_items', orderItems);
await upsert('loyalty_cards', cleanCards);
await upsert('loyalty_purchases', loyaltyPurchases);
await upsert('store_settings', storeSettings);
await upsert('stock_movements', stockMovements);
await upsert('profiles', profiles);
await upsert('activity_logs', activityLogs);
await upsert('product_images', rawProductImages);
const storageRows = [...new Map(storageFiles.map((file) => [file.path, {
  path: file.path,
  size: file.size,
  content_type: file.contentType,
}])).values()];
await upsert('storage_files', storageRows, 'path');
await upsert('image_references', imageReferences.map((row) => ({ product_id: row.productId, image_url: row.imageUrl })), 'product_id');

let uploaded = 0;
let failed = 0;
for (const entry of storageFiles) {
  const zipPath = entry.archivePath || [`imagens/${entry.path}`, `imagens/supabase/${entry.path}`].find((candidate) => zip[candidate]);
  const bytes = zip[zipPath];
  if (!bytes) { failed += 1; continue; }
  const targetPath = entry.path || `external/${String(entry.archivePath || `image-${uploaded + 1}`).split('/').pop()}`;
  const { error } = await client.storage.from(bucket).upload(targetPath, Buffer.from(bytes), {
    contentType: entry.contentType || 'application/octet-stream',
    upsert: true,
  });
  if (error) throw new Error(`imagem ${entry.path}: ${error.message}`);
  uploaded += 1;
  if (uploaded % 25 === 0) console.log(`imagens: ${uploaded}/${storageFiles.length}`);
}

console.log(JSON.stringify({
  products: products.length,
  productSizes: productSizes.length,
  categories: categories.length,
  categorySizes: categorySizes.length,
  orders: cleanOrders.length,
  orderItems: orderItems.length,
  loyaltyCards: cleanCards.length,
  loyaltyPurchases: loyaltyPurchases.length,
  stockMovements: stockMovements.length,
  activityLogs: activityLogs.length,
  profiles: profiles.length,
  productImages: rawProductImages.length,
  imagesUploaded: uploaded,
  imagesWithoutZipEntry: failed,
  imageAssociationNote: 'As referências principais e imagens adicionais foram importadas. Arquivos externos ao bucket original podem exigir remapeamento de URL.',
}, null, 2));
