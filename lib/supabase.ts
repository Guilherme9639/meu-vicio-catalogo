import { Account, Client, ID, Permission, Query, Role, Storage, TablesDB } from 'appwrite';
import { supabaseLegacy } from '@/lib/supabase-legacy';

const appwriteEndpoint = process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT;
const appwriteProjectId = process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID;
const useAppwrite = Boolean(
  appwriteEndpoint &&
  appwriteProjectId &&
  process.env.NEXT_PUBLIC_BACKEND === 'appwrite',
);

const databaseId = 'meu-vicio';
const imageBucketId = 'meu-vicio-imagens';
const authRequestTimeoutMs = 8000;
const listCacheTtlMs = 30_000;
const listCache = new Map<string, { expiresAt: number; rows: Record<string, any>[] }>();
const listRequests = new Map<string, Promise<Record<string, any>[]>>();
const adminEmails = new Set(
  (process.env.NEXT_PUBLIC_ADMIN_EMAILS || 'cardozoalmeidaguilherme@gmail.com,tileo123321@gmail.com')
    .split(',')
    .map((email) => email.trim().toLocaleLowerCase())
    .filter(Boolean),
);

const client = useAppwrite
  ? new Client().setEndpoint(appwriteEndpoint!).setProject(appwriteProjectId!)
  : null;
const account = client ? new Account(client) : null;
const tablesDB = client ? new TablesDB(client) : null;
const storage = client ? new Storage(client) : null;

const numericFields = new Set([
  'price',
  'total',
  'quantity',
  'previous_quantity',
  'new_quantity',
  'unit_price',
  'sort_order',
  'size',
]);
const booleanFields = new Set(['is_active', 'stock_deducted']);
const jsonFields = new Set([
  'size_values',
  'details',
  'order_items',
  'loyalty_purchases',
  'product_sizes',
  'prefs',
]);

function parseValue(table: string, key: string, value: unknown) {
  if (value === undefined || value === null) return value;
  if (numericFields.has(key)) {
    const number = Number(value);
    return Number.isFinite(number) ? number : value;
  }
  if (booleanFields.has(key)) return value === true || value === 'true';
  if (jsonFields.has(key) && typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}

function hydrate(table: string, row: Record<string, unknown>) {
  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(row)) {
    if (key.startsWith('$')) continue;
    result[key] = parseValue(table, key, value);
  }
  result.id = result.id || row.$id;
  return result;
}

function serializeValue(value: unknown) {
  if (value === undefined || value === null) return value;
  // The imported Appwrite tables store the legacy Supabase scalar columns
  // as longtext. Keep strings as-is, but convert numbers and booleans before
  // sending them so TablesDB does not reject product, stock, and status data.
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function serializePayload(payload: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(payload)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, serializeValue(value)]),
  );
}

function errorResult(error: unknown) {
  return {
    data: null,
    error: error instanceof Error ? error : new Error(String(error)),
  };
}

function withTimeout<T>(promise: Promise<T>, fallback: T, timeoutMs = authRequestTimeoutMs) {
  return new Promise<T>((resolve) => {
    let settled = false;
    const finish = (value: T) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(fallback), timeoutMs);
    promise.then((value) => {
      window.clearTimeout(timer);
      finish(value);
    }).catch(() => {
      window.clearTimeout(timer);
      finish(fallback);
    });
  });
}

function cacheKeyForList(table: string, queries: string[]) {
  return `${table}:${queries.join('|')}`;
}

function invalidateListCache() {
  listCache.clear();
}

async function listAll(table: string, queries = [Query.limit(5000)], useCache = true) {
  if (!tablesDB) return [];
  const key = cacheKeyForList(table, queries);
  const cached = useCache ? listCache.get(key) : null;
  if (cached && cached.expiresAt > Date.now()) return cached.rows;
  if (useCache) {
    const existing = listRequests.get(key);
    if (existing) return existing;
  }
  const request = (async () => {
    // Appwrite limits each response. The old adapter requested one page only,
    // which silently omitted rows when a table grew past the page size.
    // Keep small explicit limits (for single/maybeSingle queries), but treat
    // the compatibility layer's 5,000 limit as a page size and continue until
    // the complete table has been read.
    let requestedLimit: number | null = null;
    const baseQueries = queries.filter((query) => {
      try {
        const parsed = JSON.parse(query) as { method?: string; values?: unknown[] };
        if (parsed.method === 'limit') {
          const value = Number(parsed.values?.[0]);
          if (Number.isFinite(value)) requestedLimit = value;
          return false;
        }
        return parsed.method !== 'offset';
      } catch {
        return true;
      }
    });
    const pageSize = Math.min(Math.max(requestedLimit || 5000, 1), 5000);
    const rows: Record<string, any>[] = [];
    let offset = 0;
    while (true) {
      const pageResult = await tablesDB.listRows({
        databaseId,
        tableId: table,
        queries: [...baseQueries, Query.limit(pageSize), Query.offset(offset)],
      });
      const page = (pageResult.rows || []).map((row: Record<string, unknown>) => hydrate(table, row));
      rows.push(...page);
      offset += page.length;
      if (page.length < pageSize || (requestedLimit !== null && requestedLimit < 5000 && rows.length >= requestedLimit)) break;
    }
    const result = requestedLimit !== null && requestedLimit < 5000 ? rows.slice(0, requestedLimit) : rows;
    if (useCache) listCache.set(key, { expiresAt: Date.now() + listCacheTtlMs, rows: result });
    return result;
  })();
  if (useCache) listRequests.set(key, request);
  try {
    return await request;
  } finally {
    if (useCache) listRequests.delete(key);
  }
}

function matchesFilter(row: Record<string, any>, filter: { type: string; key: string; value: unknown }) {
  const current = row[filter.key];
  if (filter.type === 'eq') return String(current ?? '') === String(filter.value ?? '');
  if (filter.type === 'in') return (filter.value as unknown[]).some((value) => String(current ?? '') === String(value));
  if (filter.type === 'not-in') return !(filter.value as unknown[]).some((value) => String(current ?? '') === String(value));
  return true;
}

function parseNotIn(value: unknown) {
  const text = String(value || '').replace(/^\(|\)$/g, '');
  return text.split(',').map((item) => item.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
}

async function relatedRows(table: string, rows: Record<string, any>[], selection: string) {
  if (!tablesDB) return rows;
  const output = rows.map((row) => ({ ...row }));
  const needsProducts = table === 'products' && selection.includes('product_sizes(');
  const needsOrders = table === 'orders' && selection.includes('order_items(');
  const needsCards = table === 'loyalty_cards' && selection.includes('loyalty_purchases(');
  const needsProfiles = table === 'activity_logs' && selection.includes('profiles:changed_by(');
  if (needsProducts) {
    const sizes = await listAll('product_sizes');
    for (const row of output) row.product_sizes = sizes.filter((item) => item.product_id === row.id);
  }
  if (needsOrders) {
    const items = await listAll('order_items');
    for (const row of output) row.order_items = items.filter((item) => item.order_id === row.id);
  }
  if (needsCards) {
    const purchases = await listAll('loyalty_purchases');
    for (const row of output) row.loyalty_purchases = purchases.filter((item) => item.loyalty_card_id === row.id);
  }
  if (needsProfiles) {
    const profiles = await listAll('profiles');
    for (const row of output) {
      const profile = profiles.find((item) => item.id === row.changed_by);
      row.profiles = profile ? [profile] : [];
    }
  }
  return output;
}

function queryValue(value: unknown) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  return String(value);
}

function buildServerQueries(
  filters: { type: string; key: string; value: unknown }[],
  sort: { key: string; ascending: boolean } | null,
  maxRows: number | null,
) {
  const queries: string[] = [];
  filters.forEach((filter) => {
    if (filter.type === 'eq') queries.push(Query.equal(filter.key, queryValue(filter.value)));
    if (filter.type === 'in') queries.push(Query.equal(filter.key, (filter.value as unknown[]).map(queryValue)));
    if (filter.type === 'not-in') (filter.value as unknown[]).forEach((value) => queries.push(Query.notEqual(filter.key, queryValue(value))));
  });
  if (sort) queries.push(sort.ascending ? Query.orderAsc(sort.key) : Query.orderDesc(sort.key));
  queries.push(Query.limit(maxRows === null ? 5000 : Math.max(maxRows, 1)));
  return queries;
}

class AppwriteQuery {
  private operation: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private payload: Record<string, unknown> | Record<string, unknown>[] | null = null;
  private selection = '*';
  private filters: { type: string; key: string; value: unknown }[] = [];
  private sort: { key: string; ascending: boolean } | null = null;
  private maxRows: number | null = null;
  private resultMode: 'many' | 'single' | 'maybeSingle' = 'many';
  private headOnly = false;

  constructor(private readonly table: string) {}

  select(selection = '*', options?: { count?: string; head?: boolean }) {
    this.selection = selection;
    this.headOnly = Boolean(options?.head);
    return this;
  }
  insert(payload: Record<string, unknown> | Record<string, unknown>[]) { this.operation = 'insert'; this.payload = payload; return this; }
  update(payload: Record<string, unknown>) { this.operation = 'update'; this.payload = payload; return this; }
  upsert(payload: Record<string, unknown> | Record<string, unknown>[]) { this.operation = 'upsert'; this.payload = payload; return this; }
  delete() { this.operation = 'delete'; return this; }
  eq(key: string, value: unknown) { this.filters.push({ type: 'eq', key, value }); return this; }
  in(key: string, value: unknown[]) { this.filters.push({ type: 'in', key, value }); return this; }
  not(key: string, operator: string, value: unknown) {
    if (operator === 'in') this.filters.push({ type: 'not-in', key, value: parseNotIn(value) });
    return this;
  }
  order(key: string, options?: { ascending?: boolean }) { this.sort = { key, ascending: options?.ascending !== false }; return this; }
  limit(value: number) { this.maxRows = value; return this; }
  single() { this.resultMode = 'single'; return this; }
  maybeSingle() { this.resultMode = 'maybeSingle'; return this; }

  then<TResult1 = { data: any; error: unknown; count?: number }, TResult2 = never>(
    onfulfilled?: ((value: { data: any; error: unknown; count?: number }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ) {
    return this.execute().then(onfulfilled, onrejected);
  }

  catch<TResult = never>(onrejected?: ((reason: any) => TResult | PromiseLike<TResult>) | null) {
    return this.execute().catch(onrejected);
  }

  private async execute() {
    if (!tablesDB) return { data: null, error: new Error('Appwrite não está configurado.') };
    try {
      if (this.operation === 'select') {
        let rows = await listAll(this.table, buildServerQueries(this.filters, this.sort, this.maxRows));
        rows = rows.filter((row) => this.filters.every((filter) => matchesFilter(row, filter)));
        if (this.sort) {
          const { key, ascending } = this.sort;
          rows.sort((a, b) => String(a[key] ?? '').localeCompare(String(b[key] ?? '')) * (ascending ? 1 : -1));
        }
        if (this.maxRows !== null) rows = rows.slice(0, this.maxRows);
        if (this.headOnly) return { data: null, count: rows.length, error: null };
        rows = await relatedRows(this.table, rows, this.selection);
        if (this.resultMode === 'single') return { data: rows[0] || null, error: rows.length === 1 ? null : new Error('Registro não encontrado ou não único.') };
        if (this.resultMode === 'maybeSingle') return { data: rows[0] || null, error: rows.length > 1 ? new Error('Mais de um registro encontrado.') : null };
        return { data: rows, error: null };
      }

      if (this.operation === 'insert') {
        const entries = Array.isArray(this.payload) ? this.payload : [this.payload || {}];
        const created = [];
        for (const entry of entries) {
          const id = String(entry.id || ID.unique());
          const row = await tablesDB.createRow({ databaseId, tableId: this.table, rowId: id, data: serializePayload({ ...entry, id }) });
          created.push(hydrate(this.table, row));
        }
        invalidateListCache();
        return { data: this.resultMode === 'single' ? created[0] : created, error: null };
      }

      const rows = (await listAll(this.table, buildServerQueries(this.filters, null, null), false)).filter((row) => this.filters.every((filter) => matchesFilter(row, filter)));
      if (this.operation === 'delete') {
        for (const row of rows) await tablesDB.deleteRow({ databaseId, tableId: this.table, rowId: row.id });
        invalidateListCache();
        return { data: rows, error: null };
      }
      const entries = Array.isArray(this.payload) ? this.payload : [this.payload || {}];
      const changed = [];
      for (const entry of entries) {
        const existing = rows.find((row) => entry.id && row.id === entry.id) || rows[0];
        if (existing && this.operation === 'update') {
          const updated = await tablesDB.updateRow({ databaseId, tableId: this.table, rowId: existing.id, data: serializePayload(entry) });
          changed.push(hydrate(this.table, updated));
        } else if (existing && this.operation === 'upsert') {
          const updated = await tablesDB.updateRow({ databaseId, tableId: this.table, rowId: existing.id, data: serializePayload(entry) });
          changed.push(hydrate(this.table, updated));
        } else if (this.operation === 'upsert') {
          const id = String(entry.id || ID.unique());
          const created = await tablesDB.createRow({ databaseId, tableId: this.table, rowId: id, data: serializePayload({ ...entry, id }) });
          changed.push(hydrate(this.table, created));
        }
      }
      if (changed.length) invalidateListCache();
      return { data: this.resultMode === 'single' ? changed[0] : changed, error: null };
    } catch (error) {
      return errorResult(error);
    }
  }
}

function createAppwriteCompat() {
  return {
    from(table: string) { return new AppwriteQuery(table); },
    async rpc(name: string) {
      if (name === 'is_admin') {
        if (!account || !adminEmails.size) return { data: false, error: null };
        const user = await withTimeout(account.get(), null);
        return { data: adminEmails.has(String(user?.email || '').toLocaleLowerCase()), error: null };
      }
      return { data: null, error: new Error('RPC não migrada: ' + name) };
    },
    auth: {
      async getSession() {
        if (!account) return { data: { session: null }, error: null };
        const user = await withTimeout(account.get(), null);
        if (!user) return { data: { session: null }, error: null };
        return { data: { session: { user: { ...user, user_metadata: user.prefs || {} } } }, error: null };
      },
      onAuthStateChange() {
        return { data: { subscription: { unsubscribe() {} } } };
      },
      async signInWithPassword(credentials: { email: string; password: string }) {
        if (!account) return errorResult(new Error('Appwrite não está configurado.'));
        const createdSession = await withTimeout(account.createEmailPasswordSession(credentials), null);
        if (!createdSession) return errorResult(new Error('A autenticação demorou mais do que o esperado.'));
        const user = await withTimeout(account.get(), null);
        return { data: { user, session: null }, error: user ? null : new Error('Não foi possível confirmar a sessão.') };
      },
      async signOut() {
        if (!account) return { error: null };
        await withTimeout(account.deleteSession('current'), null);
        return { error: null };
      },
      async resetPasswordForEmail(email: string, options?: { redirectTo?: string }) {
        try {
          await account?.createRecovery(email, options?.redirectTo || window.location.origin + '/admin');
          return { data: {}, error: null };
        } catch (error) { return errorResult(error); }
      },
      async updateRecovery(userId: string, secret: string, password: string) {
        try {
          await account?.updateRecovery({ userId, secret, password });
          return { data: {}, error: null };
        } catch (error) { return errorResult(error); }
      },
      async updateUser(attributes: { data?: Record<string, unknown>; password?: string }) {
        try {
          if (attributes.data?.full_name) await account?.updateName(String(attributes.data.full_name));
          if (attributes.password) await account?.updatePassword({ password: attributes.password });
          return { data: await account?.get(), error: null };
        } catch (error) { return errorResult(error); }
      },
    },
    storage: {
      from() {
        return {
          async upload(filePath: string, file: File) {
            try {
              // As imagens do catálogo são públicas por definição. Sem esta
              // permissão o Appwrite aceita o upload, mas o catálogo recebe
              // 401/403 ao tentar exibir uma imagem nova.
              const result = await storage?.createFile({
                bucketId: imageBucketId,
                fileId: ID.unique(),
                file,
                permissions: [Permission.read(Role.any())],
              });
              return { data: result ? { ...result, id: result.$id } : null, error: null };
            } catch (error) { return errorResult(error); }
          },
          getPublicUrl(fileId: string) {
            return { data: { publicUrl: storage?.getFileView({ bucketId: imageBucketId, fileId }).toString() || '' } };
          },
          async list(_folder = '', options?: { limit?: number; offset?: number }) {
            try {
              const result = await storage?.listFiles({ bucketId: imageBucketId, queries: [Query.limit(options?.limit || 100), Query.offset(options?.offset || 0)] });
              return { data: result?.files || [], error: null };
            } catch (error) { return errorResult(error); }
          },
          async download(filePath: string) {
            try {
              const downloadUrl = storage?.getFileDownload({ bucketId: imageBucketId, fileId: filePath });
              if (!downloadUrl) return { data: null, error: { message: 'URL de download não disponível.' } };
              const response = await fetch(downloadUrl);
              if (!response.ok) return { data: null, error: { code: response.status, message: `Falha ao baixar o arquivo (${response.status}).` } };
              return { data: await response.blob(), error: null };
            } catch (error) { return errorResult(error); }
          },
        };
      },
    },
  };
}

export const supabase: any = useAppwrite ? createAppwriteCompat() : supabaseLegacy;
