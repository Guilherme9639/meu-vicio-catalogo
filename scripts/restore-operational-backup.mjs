import { readFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';
import { createClient } from '@supabase/supabase-js';

const backupPath = process.env.MEU_VICIO_BACKUP || 'C:/Users/Guilherme/Downloads/backup-meu-vicio-completo-2026-12-16.zip';
const supabaseUrl = process.env.SUPABASE_URL;
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;

if (!supabaseUrl || !publishableKey) {
  throw new Error('SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY são obrigatórios.');
}

const zip = unzipSync(new Uint8Array(await readFile(backupPath)));
const backup = JSON.parse(strFromU8(zip['dados/catalogo.json']));
const db = createClient(supabaseUrl, publishableKey, { auth: { persistSession: false } });

async function upsert(table, rows, onConflict = 'id') {
  if (!rows.length) return;
  for (let offset = 0; offset < rows.length; offset += 50) {
    const batch = rows.slice(offset, offset + 50);
    const { error } = await db.from(table).upsert(batch, { onConflict });
    if (error) throw new Error(`${table} (${offset + 1}-${offset + batch.length}): ${error.message}`);
  }
}

const orders = backup.orders || [];
const cleanOrders = orders.map(({ order_items, ...order }) => order);
const orderItems = orders.flatMap((order) => order.order_items || []);
const cards = backup.loyaltyCards || [];
const cleanCards = cards.map(({ loyalty_purchases, ...card }) => card);
const loyaltyPurchases = cards.flatMap((card) => card.loyalty_purchases || []);

// Restaura somente tabelas operacionais ausentes. Produtos, tamanhos e imagens
// não são tocados para preservar a base atual e os vínculos já corrigidos.
await upsert('orders', cleanOrders);
await upsert('order_items', orderItems);
await upsert('loyalty_cards', cleanCards);
await upsert('loyalty_purchases', loyaltyPurchases);
await upsert('stock_movements', backup.stockMovements || []);
await upsert('activity_logs', backup.activityLogs || []);
const storageFiles = [...new Map((backup.storageFiles || []).map((file) => [file.path, {
  path: file.path,
  size: file.size,
  content_type: file.contentType,
}])).values()];
await upsert('storage_files', storageFiles, 'path');

console.log(JSON.stringify({
  backupExportedAt: backup.exportedAt,
  orders: cleanOrders.length,
  orderItems: orderItems.length,
  loyaltyCards: cleanCards.length,
  loyaltyPurchases: loyaltyPurchases.length,
  stockMovements: backup.stockMovements?.length || 0,
  activityLogs: backup.activityLogs?.length || 0,
  storageFiles: storageFiles.length,
  preserved: ['products', 'product_sizes', 'product_images', 'image_references'],
}, null, 2));
