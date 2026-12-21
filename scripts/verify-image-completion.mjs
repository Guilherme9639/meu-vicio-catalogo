import { createClient } from '@supabase/supabase-js';

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
const count = async (table, filter) => {
  let query = db.from(table).select('id', { count: 'exact', head: true });
  if (filter) query = filter(query);
  const result = await query;
  if (result.error) throw result.error;
  return result.count || 0;
};
const products = await count('products');
const withoutImage = await count('products', (query) => query.is('image_url', null));
const imageRecords = await count('product_images');
const storage = await db.storage.from('meu-vicio-imagens').list('products', { limit: 1000 });
if (storage.error) throw storage.error;
console.log(JSON.stringify({ products, withoutImage, productImageRecords: imageRecords, productFilesInStorage: storage.data?.length || 0 }, null, 2));
