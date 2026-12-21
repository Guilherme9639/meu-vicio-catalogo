import { createClient } from '@supabase/supabase-js';

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });

const { data: products, error: productsError } = await db
  .from('products')
  .select('id,name,category,image_url,created_at,updated_at')
  .order('created_at', { ascending: true });
if (productsError) throw productsError;

const { data: references, error: referencesError } = await db
  .from('image_references')
  .select('product_id,image_url');
if (referencesError) throw referencesError;

const { data: files, error: filesError } = await db
  .from('storage_files')
  .select('path,size,content_type')
  .order('path');
if (filesError) throw filesError;

const missing = products.filter((product) => !product.image_url).map((product) => ({
  id: product.id,
  name: product.name,
  category: product.category,
  created_at: product.created_at,
  updated_at: product.updated_at,
  legacy_reference: references.find((reference) => reference.product_id === product.id)?.image_url || null,
}));

console.log(JSON.stringify({
  products: products.length,
  withImage: products.length - missing.length,
  withoutImage: missing.length,
  missing,
  storageFiles: files.length,
  storagePaths: files.map((file) => file.path),
}, null, 2));
