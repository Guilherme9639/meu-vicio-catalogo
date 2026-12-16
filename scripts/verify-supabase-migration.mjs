import { createClient } from '@supabase/supabase-js';
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_PUBLISHABLE_KEY;
const db = createClient(url, key, { auth: { persistSession: false } });
const tables = ['categories','category_sizes','products','product_sizes','orders','order_items','loyalty_cards','loyalty_purchases','stock_movements','activity_logs','storage_files','image_references'];
const result = {};
for (const table of tables) {
  const { count, error } = await db.from(table).select('*', { count: 'exact', head: true });
  if (error) throw new Error(`${table}: ${error.message}`);
  result[table] = count;
}
const { data: files, error: storageError } = await db.storage.from('meu-vicio-imagens').list('', { limit: 1000 });
if (storageError) throw new Error(`storage: ${storageError.message}`);
result.storage_bucket_files = files?.length || 0;
console.log(JSON.stringify(result, null, 2));
