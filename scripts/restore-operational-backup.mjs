import { readFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';
import { createClient } from '@supabase/supabase-js';

const args = process.argv.slice(2);
if (args.some((arg) => !['--dry-run', '--apply'].includes(arg)) ||
    (args.includes('--dry-run') && args.includes('--apply'))) {
  throw new Error('Use --dry-run (padrão) ou --apply.');
}

const apply = args.includes('--apply');
const backupPath = process.env.MEU_VICIO_BACKUP;
if (!backupPath) throw new Error('Informe o caminho do ZIP em MEU_VICIO_BACKUP.');

const tables = [
  'orders', 'order_items', 'loyalty_cards', 'loyalty_purchases',
  'stock_movements', 'activity_logs',
];

function list(value, field) {
  if (!Array.isArray(value) || value.some((row) => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw new Error('Lista inválida ou ausente: ' + field);
  }
  return value;
}

function buildPlan(backup) {
  if (!backup || typeof backup !== 'object' || Array.isArray(backup)) {
    throw new Error('O JSON do backup deve conter um objeto.');
  }
  // Existem dois formatos v5: o exportado pelo painel (campos no topo)
  // e o automatizado (tabelas dentro de records).
  if (backup.version === 5 && backup.format !== 'meu-vicio-backup-completo') {
    throw new Error('Formato v5 inválido: manifesto não reconhecido.');
  }
  if (backup.version === 5 && Object.hasOwn(backup, 'records')) {
    if (!backup.records ||
        typeof backup.records !== 'object' || Array.isArray(backup.records)) {
      throw new Error('Formato v5 inválido: esperava o manifesto e o objeto records.');
    }
    // A restauração operacional v5 não toca em fotos nem em seus metadados.
    return Object.fromEntries(tables.map((table) => [
      table, list(backup.records[table], 'records.' + table),
    ]));
  }
  if (Object.hasOwn(backup, 'records') || (backup.version != null &&
      ![1, 2, 3, 4, 5].includes(backup.version))) {
    throw new Error('Versão de backup não suportada: ' + String(backup.version));
  }
  if (!['orders', 'loyaltyCards', 'stockMovements', 'activityLogs'].some((field) =>
    Object.hasOwn(backup, field))) {
    throw new Error('Nenhum campo operacional reconhecido no backup legado.');
  }
  if (backup.version === 5) {
    for (const field of ['orders', 'loyaltyCards', 'stockMovements', 'activityLogs']) {
      list(backup[field], field);
    }
  }
  const optional = (obj, key) => Object.hasOwn(obj, key) ? list(obj[key], key) : [];
  const orders = optional(backup, 'orders');
  const cards = optional(backup, 'loyaltyCards');
  // No v5 do painel, não altere o cadastro de arquivos nem as imagens.
  const files = backup.version === 5 ? [] : optional(backup, 'storageFiles');
  if (files.some((file) => typeof file.path !== 'string' || !file.path.trim())) {
    throw new Error('O metadado de armazenamento legado não tem um caminho válido.');
  }
  return {
    orders: orders.map(({ order_items, ...order }) => order),
    order_items: orders.flatMap((order) => optional(order, 'order_items')),
    loyalty_cards: cards.map(({ loyalty_purchases, ...card }) => card),
    loyalty_purchases: cards.flatMap((card) => optional(card, 'loyalty_purchases')),
    stock_movements: optional(backup, 'stockMovements'),
    activity_logs: optional(backup, 'activityLogs'),
    ...(backup.version === 5 ? {} : {storage_files: [...new Map(files.map((file) => [file.path, {
      path: file.path,
      size: file.size,
      content_type: file.contentType,
    }])).values()]}),
  };
}

const zip = unzipSync(new Uint8Array(await readFile(backupPath)));
const manifest = zip['dados/catalogo.json'];
if (!manifest) throw new Error('O ZIP não contém dados/catalogo.json.');
const backup = JSON.parse(strFromU8(manifest));
const plan = buildPlan(backup);
const counts = Object.fromEntries(Object.entries(plan).map(([table, rows]) => [table, rows.length]));

if (apply) {
  const supabaseUrl = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !publishableKey) {
    throw new Error('Para --apply, informe SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY.');
  }
  const db = createClient(supabaseUrl, publishableKey, { auth: { persistSession: false } });
  for (const [table, rows] of Object.entries(plan)) {
    for (let offset = 0; offset < rows.length; offset += 50) {
      const batch = rows.slice(offset, offset + 50);
      const { error } = await db.from(table).upsert(batch, {
        onConflict: table === 'storage_files' ? 'path' : 'id',
      });
      if (error) {
        throw new Error(table + ' (lote a partir do registro ' + (offset + 1) +
          '): ' + error.message + '. Lotes anteriores podem já ter sido gravados.');
      }
    }
  }
}

console.log(JSON.stringify({
  mode: apply ? 'applied' : 'dry-run',
  backupVersion: backup.version ?? 'legacy',
  backupExportedAt: backup.exportedAt,
  counts,
  preserved: ['products', 'product_sizes', 'product_images', 'image_references'],
}, null, 2));
