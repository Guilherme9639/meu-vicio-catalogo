import { readFile, writeFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';

const backupPath = process.env.MEU_VICIO_BACKUP || 'C:/Users/Guilherme/Downloads/backup-meu-vicio-completo-2026-12-16.zip';
const outputPath = process.env.MEU_VICIO_SQL || 'tmp/supabase-import.sql';

const zip = unzipSync(new Uint8Array(await readFile(backupPath)));
const backup = JSON.parse(strFromU8(zip['dados/catalogo.json']));
const sourceRecords = backup.records || backup;
const categories = sourceRecords.categories || backup.categories || [];
const categorySizes = sourceRecords.category_sizes || backup.categorySizes || [];
const products = sourceRecords.products || backup.products || [];
const orders = sourceRecords.orders || backup.orders || [];
const loyaltyCards = sourceRecords.loyalty_cards || backup.loyaltyCards || [];
const storeSettings = sourceRecords.store_settings || (Array.isArray(backup.store) ? backup.store : (backup.store ? [backup.store] : []));
const stockMovements = sourceRecords.stock_movements || backup.stockMovements || [];
const profiles = sourceRecords.profiles || backup.profiles || [];
const activityLogs = sourceRecords.activity_logs || backup.activityLogs || [];
const storageFiles = sourceRecords.storage_files || backup.storageFiles || [];
const imageReferences = backup.imageReferences || products.map((product) => ({ productId: product.id, imageUrl: product.image_url || null }));
const productImages = sourceRecords.product_images || backup.productImages || [];

function quote(value) {
  if (value === undefined || value === null) return 'NULL';
  return `'${String(value).replaceAll("'", "''")}'`;
}

function json(value) {
  return `${quote(JSON.stringify(value ?? null))}::jsonb`;
}

function text(value) { return quote(value); }
function number(value) { return value === undefined || value === null || value === '' ? 'NULL' : String(Number(value)); }
function bool(value) { return value === undefined || value === null ? 'NULL' : (value ? 'TRUE' : 'FALSE'); }
function time(value) { return value ? `${quote(value)}::timestamptz` : 'NULL'; }

function insert(table, columns, rows, conflict = 'id') {
  if (!rows.length) return '';
  const values = rows.map((row) => `(${columns.map((column) => column.value(row)).join(', ')})`).join(',\n');
  const updates = columns.filter((column) => column.name !== conflict).map((column) => `${column.name}=EXCLUDED.${column.name}`).join(', ');
  return `INSERT INTO public.${table} (${columns.map((column) => column.name).join(', ')}) VALUES\n${values}\nON CONFLICT (${conflict}) DO UPDATE SET ${updates};\n`;
}

const ddl = `
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.categories (
  id text PRIMARY KEY, name text NOT NULL, created_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.category_sizes (
  id text PRIMARY KEY, category_id text, size_label text, size_values jsonb, sort_order integer, created_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.products (
  id text PRIMARY KEY, name text NOT NULL, category text, color text, price numeric, description text,
  is_active boolean DEFAULT true, image_url text, tag text, created_at timestamptz, updated_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.product_sizes (
  id text PRIMARY KEY, product_id text, size numeric, quantity numeric
);
CREATE TABLE IF NOT EXISTS public.orders (
  id text PRIMARY KEY, whatsapp_number text, total numeric, status text, created_at timestamptz,
  customer_name text, notes text, stock_deducted boolean DEFAULT false
);
CREATE TABLE IF NOT EXISTS public.order_items (
  id text PRIMARY KEY, order_id text, quantity numeric, product_id text, unit_price numeric,
  product_name text, selected_size text
);
CREATE TABLE IF NOT EXISTS public.loyalty_cards (
  id text PRIMARY KEY, customer_name text, customer_phone text, created_at timestamptz, updated_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.loyalty_purchases (
  id text PRIMARY KEY, created_at timestamptz, purchase_date date, loyalty_card_id text
);
CREATE TABLE IF NOT EXISTS public.store_settings (
  id text PRIMARY KEY, store_name text, hours text, whatsapp_primary text, whatsapp_primary_label text,
  whatsapp_secondary text, whatsapp_secondary_label text, whatsapp_message text, created_at timestamptz, updated_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.stock_movements (
  id text PRIMARY KEY, product_id text, product_name text, size_label text, previous_quantity numeric,
  new_quantity numeric, reason text, changed_by text, created_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.profiles (
  id text PRIMARY KEY, full_name text, avatar_url text, updated_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id text PRIMARY KEY, action text, entity_type text, entity_id text, description text, details jsonb,
  changed_by text, created_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.product_images (
  id text PRIMARY KEY, product_id text, image_url text, sort_order integer DEFAULT 0, created_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.storage_files (
  path text PRIMARY KEY, size bigint, content_type text
);
CREATE TABLE IF NOT EXISTS public.image_references (
  product_id text PRIMARY KEY, image_url text
);

CREATE INDEX IF NOT EXISTS products_category_idx ON public.products(category);
CREATE INDEX IF NOT EXISTS product_sizes_product_idx ON public.product_sizes(product_id);
CREATE INDEX IF NOT EXISTS orders_created_idx ON public.orders(created_at DESC);
CREATE INDEX IF NOT EXISTS stock_movements_product_idx ON public.stock_movements(product_id);

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated;
`;

const policies = [
  'categories', 'category_sizes', 'products', 'product_sizes', 'orders', 'order_items',
  'loyalty_cards', 'loyalty_purchases', 'store_settings', 'stock_movements', 'profiles',
  'activity_logs', 'product_images', 'storage_files', 'image_references',
].map((table) => `
ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "migration_anon_all" ON public.${table};
DROP POLICY IF EXISTS "migration_authenticated_all" ON public.${table};
CREATE POLICY "migration_anon_all" ON public.${table} FOR ALL TO anon USING (true) WITH CHECK (true);
CREATE POLICY "migration_authenticated_all" ON public.${table} FOR ALL TO authenticated USING (true) WITH CHECK (true);
`).join('\n');

const records = [];
records.push(insert('categories', [
  { name: 'id', value: (r) => text(r.id) }, { name: 'name', value: (r) => text(r.name) }, { name: 'created_at', value: (r) => time(r.created_at) },
], categories));
records.push(insert('category_sizes', [
  { name: 'id', value: (r) => text(r.id) }, { name: 'category_id', value: (r) => text(r.category_id) }, { name: 'size_label', value: (r) => text(r.size_label) },
  { name: 'size_values', value: (r) => json(r.size_values) }, { name: 'sort_order', value: (r) => number(r.sort_order) }, { name: 'created_at', value: (r) => time(r.created_at) },
], categorySizes));
records.push(insert('products', [
  { name: 'id', value: (r) => text(r.id) }, { name: 'name', value: (r) => text(r.name) }, { name: 'category', value: (r) => text(r.category) },
  { name: 'color', value: (r) => text(r.color) }, { name: 'price', value: (r) => number(r.price) }, { name: 'description', value: (r) => text(r.description) },
  { name: 'is_active', value: (r) => bool(r.is_active) }, { name: 'image_url', value: (r) => text(r.image_url) }, { name: 'tag', value: (r) => text(r.tag) },
  { name: 'created_at', value: (r) => time(r.created_at) }, { name: 'updated_at', value: (r) => time(r.updated_at) },
], products));
const productSizes = sourceRecords.product_sizes || products.flatMap((product) => product.product_sizes || []);
records.push(insert('product_sizes', [
  { name: 'id', value: (r) => text(r.id) }, { name: 'product_id', value: (r) => text(r.product_id) },
  { name: 'size', value: (r) => number(r.size) }, { name: 'quantity', value: (r) => number(r.quantity) },
], productSizes));
const orderItems = sourceRecords.order_items || orders.flatMap((order) => order.order_items || []);
records.push(insert('orders', [
  { name: 'id', value: (r) => text(r.id) }, { name: 'whatsapp_number', value: (r) => text(r.whatsapp_number) },
  { name: 'total', value: (r) => number(r.total) }, { name: 'status', value: (r) => text(r.status) }, { name: 'created_at', value: (r) => time(r.created_at) },
  { name: 'customer_name', value: (r) => text(r.customer_name) }, { name: 'notes', value: (r) => text(r.notes) }, { name: 'stock_deducted', value: (r) => bool(r.stock_deducted) },
], orders));
records.push(insert('order_items', [
  { name: 'id', value: (r) => text(r.id) }, { name: 'order_id', value: (r) => text(r.order_id) }, { name: 'quantity', value: (r) => number(r.quantity) },
  { name: 'product_id', value: (r) => text(r.product_id) }, { name: 'unit_price', value: (r) => number(r.unit_price) }, { name: 'product_name', value: (r) => text(r.product_name) },
  { name: 'selected_size', value: (r) => text(r.selected_size) },
], orderItems));
const purchases = sourceRecords.loyalty_purchases || loyaltyCards.flatMap((card) => card.loyalty_purchases || []);
records.push(insert('loyalty_cards', [
  { name: 'id', value: (r) => text(r.id) }, { name: 'customer_name', value: (r) => text(r.customer_name) }, { name: 'customer_phone', value: (r) => text(r.customer_phone) },
  { name: 'created_at', value: (r) => time(r.created_at) }, { name: 'updated_at', value: (r) => time(r.updated_at) },
], loyaltyCards));
records.push(insert('loyalty_purchases', [
  { name: 'id', value: (r) => text(r.id) }, { name: 'created_at', value: (r) => time(r.created_at) }, { name: 'purchase_date', value: (r) => text(r.purchase_date) },
  { name: 'loyalty_card_id', value: (r) => text(r.loyalty_card_id) },
], purchases));
records.push(insert('store_settings', [
  { name: 'id', value: (r) => text(r.id) }, { name: 'store_name', value: (r) => text(r.store_name) }, { name: 'hours', value: (r) => text(r.hours) },
  { name: 'whatsapp_primary', value: (r) => text(r.whatsapp_primary) }, { name: 'whatsapp_primary_label', value: (r) => text(r.whatsapp_primary_label) },
  { name: 'whatsapp_secondary', value: (r) => text(r.whatsapp_secondary) }, { name: 'whatsapp_secondary_label', value: (r) => text(r.whatsapp_secondary_label) },
  { name: 'whatsapp_message', value: (r) => text(r.whatsapp_message) }, { name: 'created_at', value: (r) => time(r.created_at) }, { name: 'updated_at', value: (r) => time(r.updated_at) },
], storeSettings));
records.push(insert('stock_movements', [
  { name: 'id', value: (r) => text(r.id) }, { name: 'product_id', value: (r) => text(r.product_id) }, { name: 'product_name', value: (r) => text(r.product_name) },
  { name: 'size_label', value: (r) => text(r.size_label) }, { name: 'previous_quantity', value: (r) => number(r.previous_quantity) }, { name: 'new_quantity', value: (r) => number(r.new_quantity) },
  { name: 'reason', value: (r) => text(r.reason) }, { name: 'changed_by', value: (r) => text(r.changed_by) }, { name: 'created_at', value: (r) => time(r.created_at) },
], stockMovements));
records.push(insert('profiles', [
  { name: 'id', value: (r) => text(r.id) }, { name: 'full_name', value: (r) => text(r.full_name) }, { name: 'avatar_url', value: (r) => text(r.avatar_url) }, { name: 'updated_at', value: (r) => time(r.updated_at) },
], profiles));
records.push(insert('activity_logs', [
  { name: 'id', value: (r) => text(r.id) }, { name: 'action', value: (r) => text(r.action) }, { name: 'entity_type', value: (r) => text(r.entity_type) },
  { name: 'entity_id', value: (r) => text(r.entity_id) }, { name: 'description', value: (r) => text(r.description) }, { name: 'details', value: (r) => json(r.details) },
  { name: 'changed_by', value: (r) => text(r.changed_by) }, { name: 'created_at', value: (r) => time(r.created_at) },
], activityLogs));
records.push(insert('storage_files', [
  { name: 'path', value: (r) => text(r.path) }, { name: 'size', value: (r) => number(r.size) }, { name: 'content_type', value: (r) => text(r.contentType) },
], storageFiles, 'path'));
records.push(insert('image_references', [
  { name: 'product_id', value: (r) => text(r.productId) }, { name: 'image_url', value: (r) => text(r.imageUrl) },
], imageReferences, 'product_id'));
records.push(insert('product_images', [
  { name: 'id', value: (r) => text(r.id) }, { name: 'product_id', value: (r) => text(r.product_id) },
  { name: 'image_url', value: (r) => text(r.image_url) }, { name: 'sort_order', value: (r) => number(r.sort_order) },
  { name: 'created_at', value: (r) => time(r.created_at) },
], productImages));

const sql = [
  '-- Meu Vício: importação segura do backup para o Supabase',
  '-- Gerado sem apagar dados existentes. IDs originais são preservados.',
  ddl,
  policies,
  ...records,
  'SELECT \'IMPORT_DATABASE_DONE\' AS status;',
].join('\n');

await writeFile(outputPath, sql, 'utf8');
console.log(JSON.stringify({ outputPath, bytes: Buffer.byteLength(sql), products: products.length, productSizes: productSizes.length, orders: orders.length, orderItems: orderItems.length, images: storageFiles.length, productImages: productImages.length }, null, 2));
