import { supabaseLegacy } from '@/lib/supabase-legacy';

type CatalogPayload = {
  data: Record<string, unknown>[];
  categoryRows: Record<string, unknown>[];
  categorySizeRows: Record<string, unknown>[];
  settings: Record<string, unknown> | null;
};

const cacheTtlMs = 5 * 60_000;
let cached: { expiresAt: number; payload: CatalogPayload } | null = null;
let inFlight: Promise<CatalogPayload> | null = null;

async function loadCatalog() {
  if (!supabaseLegacy) throw new Error('Supabase não está configurado.');
  const [productsResult, categoriesResult, categorySizesResult, productSizesResult, settingsResult] = await Promise.all([
    supabaseLegacy
      .from('products')
      .select('id,name,category,color,tag,price,description,image_url,created_at,product_sizes(size,quantity)')
      .eq('is_active', true)
      .order('created_at', { ascending: false }),
    supabaseLegacy.from('categories').select('id,name').order('name', { ascending: true }),
    supabaseLegacy.from('category_sizes').select('id,category_id,size_label,size_values,sort_order').order('sort_order', { ascending: true }),
    supabaseLegacy.from('product_sizes').select('id,product_id,size,quantity'),
    supabaseLegacy
      .from('store_settings')
      .select('store_name,hours,whatsapp_primary,whatsapp_primary_label,whatsapp_secondary,whatsapp_secondary_label,whatsapp_message')
      .eq('id', 'default')
      .maybeSingle(),
  ]);
  if (productsResult.error) throw productsResult.error;
  if (categoriesResult.error) throw categoriesResult.error;
  if (categorySizesResult.error) throw categorySizesResult.error;
  if (productSizesResult.error) throw productSizesResult.error;
  if (settingsResult.error) throw settingsResult.error;

  const productRows = (productsResult.data || []) as Record<string, unknown>[];
  const categoryRows = (categoriesResult.data || []) as Record<string, unknown>[];
  const categorySizeRows = (categorySizesResult.data || []) as Record<string, unknown>[];
  const productSizeRows = (productSizesResult.data || []) as Record<string, unknown>[];
  const productSizesByProduct = new Map<string, Record<string, unknown>[]>();
  productSizeRows.forEach((row) => {
    const productId = typeof row.product_id === 'string' ? row.product_id : '';
    if (!productId) return;
    const current = productSizesByProduct.get(productId) || [];
    current.push(row);
    productSizesByProduct.set(productId, current);
  });
  const data = productRows.map((row) => ({
    ...row,
    product_sizes: productSizesByProduct.get(
      typeof row.id === 'string' ? row.id : typeof row.$id === 'string' ? row.$id : '',
    ) || [],
  }));
  return {
    data,
    categoryRows,
    categorySizeRows,
    settings: (settingsResult.data || null) as Record<string, unknown> | null,
  };
}

export async function GET() {
  try {
    if (cached && cached.expiresAt > Date.now()) {
      return Response.json(cached.payload, {
        headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' },
      });
    }
    if (!inFlight) inFlight = loadCatalog();
    const payload = await inFlight;
    cached = { expiresAt: Date.now() + cacheTtlMs, payload };
    return Response.json(payload, {
      headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' },
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'Não foi possível carregar o catálogo.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  } finally {
    inFlight = null;
  }
}
