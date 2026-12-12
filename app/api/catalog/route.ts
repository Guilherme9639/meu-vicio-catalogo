import { Client, Query, TablesDB } from 'appwrite';

type CatalogPayload = {
  data: Record<string, unknown>[];
  categoryRows: Record<string, unknown>[];
  categorySizeRows: Record<string, unknown>[];
};

const cacheTtlMs = 5 * 60_000;
let cached: { expiresAt: number; payload: CatalogPayload } | null = null;
let inFlight: Promise<CatalogPayload> | null = null;

function getTables() {
  const endpoint = process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT;
  const projectId = process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID;
  if (!endpoint || !projectId) return null;
  const client = new Client().setEndpoint(endpoint).setProject(projectId);
  return new TablesDB(client);
}

async function loadCatalog() {
  const tablesDB = getTables();
  if (!tablesDB) throw new Error('Appwrite não está configurado.');
  const databaseId = 'meu-vicio';
  const rows = async (tableId: string, queries: string[] = [Query.limit(5000)]) => {
    const result = await tablesDB.listRows({ databaseId, tableId, queries });
    return (result.rows || []) as Record<string, unknown>[];
  };

  const [productRows, categoryRows, categorySizeRows, productSizeRows] = await Promise.all([
    rows('products', [Query.equal('is_active', 'true'), Query.orderDesc('created_at'), Query.limit(5000)]),
    rows('categories', [Query.orderAsc('name'), Query.limit(5000)]),
    rows('category_sizes', [Query.orderAsc('sort_order'), Query.limit(5000)]),
    rows('product_sizes'),
  ]);
  const productSizesByProduct = new Map<string, Record<string, unknown>[]>();
  productSizeRows.forEach((row) => {
    const productId = String(row.product_id || '');
    if (!productId) return;
    const current = productSizesByProduct.get(productId) || [];
    current.push(row);
    productSizesByProduct.set(productId, current);
  });
  const data = productRows.map((row) => ({
    ...row,
    product_sizes: productSizesByProduct.get(String(row.id || row.$id || '')) || [],
  }));
  return { data, categoryRows, categorySizeRows };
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
