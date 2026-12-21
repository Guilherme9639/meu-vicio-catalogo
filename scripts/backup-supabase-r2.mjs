import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { strToU8, zipSync } from 'fflate';

const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
if (!supabaseUrl) throw new Error('Variável obrigatória ausente: SUPABASE_URL.');
if (!supabaseKey) throw new Error('Variável obrigatória ausente: SUPABASE_SERVICE_ROLE_KEY.');

const bucketId = process.env.SUPABASE_BUCKET_ID || 'meu-vicio-imagens';
const outputDir = path.resolve(process.env.BACKUP_OUTPUT_DIR || 'backup-output');
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const filename = `backup-meu-vicio-completo-${today}.zip`;
const supabase = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
const tableNames = ['categories', 'category_sizes', 'products', 'product_sizes', 'product_images', 'orders', 'order_items', 'loyalty_cards', 'loyalty_purchases', 'store_settings', 'stock_movements', 'activity_logs', 'profiles'];

async function listAuthUsers(warnings) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    warnings.push('Usuários do Auth não foram exportados: SUPABASE_SERVICE_ROLE_KEY não está configurada. Os perfis públicos foram exportados, mas os acessos precisarão ser recriados no destino.');
    return { users: [], complete: false };
  }
  const users = [];
  for (let page = 1; ; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) {
      warnings.push(`Usuários do Auth não foram exportados: ${error.message}`);
      return { users: [], complete: false };
    }
    for (const user of data?.users || []) {
      users.push({
        id: user.id,
        email: user.email || null,
        phone: user.phone || null,
        createdAt: user.created_at || null,
        confirmedAt: user.confirmed_at || null,
        lastSignInAt: user.last_sign_in_at || null,
        role: user.role || null,
        userMetadata: user.user_metadata || {},
        appMetadata: user.app_metadata || {},
      });
    }
    if (!data?.users || data.users.length < 1000) return { users, complete: true };
  }
}

function safePath(value) {
  return String(value || 'arquivo').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.\./g, '_');
}

function isImageUrl(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value) && /r2\.dev|r2\.cloudflarestorage\.com|cloudflare|supabase\.co\/storage/i.test(value);
}

function imageUrlsFrom(records) {
  const urls = new Map();
  const visit = (value, location) => {
    if (typeof value === 'string' && isImageUrl(value)) urls.set(value, location);
    else if (Array.isArray(value)) value.forEach((item, index) => visit(item, `${location}[${index}]`));
    else if (value && typeof value === 'object') Object.entries(value).forEach(([key, item]) => visit(item, `${location}.${key}`));
  };
  visit(records, 'records');
  return urls;
}

async function listRows(table) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select('*').range(from, from + 999);
    if (error) throw new Error(`Falha ao exportar ${table}: ${error.message}`);
    rows.push(...(data || []));
    if (!data || data.length < 1000) return rows;
  }
}

async function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (Buffer.isBuffer(value)) return new Uint8Array(value);
  if (value && typeof value.arrayBuffer === 'function') return new Uint8Array(await value.arrayBuffer());
  throw new Error('Formato de arquivo não reconhecido.');
}

async function listStorageFiles() {
  const files = [];
  const zipFiles = {};
  async function walk(prefix = '') {
    for (let offset = 0; ; offset += 100) {
      const { data, error } = await supabase.storage.from(bucketId).list(prefix, { limit: 100, offset, sortBy: { column: 'name', order: 'asc' } });
      if (error) throw new Error(`Falha ao listar imagens do Supabase: ${error.message}`);
      const entries = data || [];
      for (const entry of entries) {
        const fullPath = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (!entry.id) { await walk(fullPath); continue; }
        const { data: downloaded, error: downloadError } = await supabase.storage.from(bucketId).download(fullPath);
        if (downloadError) throw new Error(`Falha ao baixar imagem ${fullPath}: ${downloadError.message}`);
        const bytes = await toBytes(downloaded);
        zipFiles[`imagens/supabase/${safePath(fullPath)}`] = bytes;
        files.push({ source: 'supabase', path: fullPath, size: bytes.byteLength, contentType: entry.metadata?.mimetype || 'application/octet-stream' });
      }
      if (entries.length < 100) break;
    }
  }
  await walk();
  return { files, zipFiles };
}

async function downloadReferencedRemoteImages(records, warnings) {
  const files = [];
  const zipFiles = {};
  for (const [url, location] of imageUrlsFrom(records)) {
    if (/supabase\.co\/storage/i.test(url)) continue;
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const parsed = new URL(url);
      const baseName = safePath(parsed.pathname.split('/').filter(Boolean).slice(-2).join('-')) || `imagem-${files.length + 1}`;
      const extension = (response.headers.get('content-type') || '').split('/')[1]?.split(';')[0] || 'bin';
      const fileName = /\.[a-z0-9]{2,5}$/i.test(baseName) ? baseName : `${baseName}.${extension}`;
      const archivePath = `imagens/cloudflare-r2/${files.length + 1}-${fileName}`;
      zipFiles[archivePath] = bytes;
      files.push({ source: 'cloudflare-r2', url, location, archivePath, size: bytes.byteLength, contentType: response.headers.get('content-type') || 'application/octet-stream' });
    } catch (error) {
      warnings.push(`Não foi possível baixar a imagem externa ${url}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { files, zipFiles };
}

async function getGoogleToken() {
  const clientId = process.env.GOOGLE_CLIENT_ID || process.env.GMAIL_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || process.env.GMAIL_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN || process.env.GMAIL_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) throw new Error('Google não configurado: informe o cliente OAuth e o refresh token.');
  const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }) });
  if (!response.ok) throw new Error(`Google recusou a autenticação (${response.status}).`);
  return (await response.json()).access_token;
}

async function uploadToDrive(filePath) {
  const folderId = process.env.GOOGLE_DRIVE_FOLDER_ID;
  if (!folderId) throw new Error('Google Drive não configurado: informe GOOGLE_DRIVE_FOLDER_ID.');
  const token = await getGoogleToken();
  const content = await readFile(filePath);
  const metadata = { name: filename, parents: [folderId] };
  const boundary = `backup-${Date.now()}`;
  const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`), Buffer.from(`--${boundary}\r\nContent-Type: application/zip\r\n\r\n`), content, Buffer.from(`\r\n--${boundary}--`)]);
  const response = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
  if (!response.ok) throw new Error(`Google Drive recusou o upload (${response.status}).`);
  return response.json();
}

function encodeHeader(value) { return `=?UTF-8?B?${Buffer.from(value).toString('base64')}?=`; }

async function sendEmail(filePath, driveFile) {
  const sender = process.env.GMAIL_SENDER_EMAIL;
  const recipients = (process.env.BACKUP_RECIPIENTS || 'cardozoalmeidaguilherme@gmail.com,tileo123321@gmail.com').split(',').map((value) => value.trim()).filter(Boolean);
  if (!sender || !recipients.length) throw new Error('E-mail não configurado: informe GMAIL_SENDER_EMAIL e BACKUP_RECIPIENTS.');
  const token = await getGoogleToken();
  const fileContent = await readFile(filePath);
  const canAttach = fileContent.byteLength <= 24 * 1024 * 1024;
  const boundary = `backup-mail-${Date.now()}`;
  const parts = [`From: ${sender}`, `To: ${recipients.join(', ')}`, `Subject: ${encodeHeader(`Backup completo Meu Vício - ${today}`)}`, 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${boundary}"`, '', `--${boundary}`, 'Content-Type: text/plain; charset="UTF-8"', '', canAttach ? `Backup completo gerado em ${today}. O arquivo foi salvo no Google Drive e está anexado.\n${driveFile.webViewLink || ''}` : `Backup completo gerado em ${today}. O arquivo excede o limite de anexo do Gmail e foi salvo no Google Drive.\n${driveFile.webViewLink || ''}`];
  if (canAttach) parts.push('', `--${boundary}`, `Content-Type: application/zip; name="${filename}"`, `Content-Disposition: attachment; filename="${filename}"`, 'Content-Transfer-Encoding: base64', '', fileContent.toString('base64'));
  parts.push(`--${boundary}--`);
  const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ raw: Buffer.from(parts.join('\r\n')).toString('base64url') }) });
  if (!response.ok) throw new Error(`Gmail recusou o envio (${response.status}).`);
  return response.json();
}

async function main() {
  const records = {};
  for (const table of tableNames) records[table] = await listRows(table);
  const warnings = [];
  const auth = await listAuthUsers(warnings);
  const supabaseImages = await listStorageFiles();
  const remoteImages = await downloadReferencedRemoteImages(records, warnings);
  const storageFiles = [...supabaseImages.files, ...remoteImages.files];
  const zipFiles = { ...supabaseImages.zipFiles, ...remoteImages.zipFiles };
  if (records.products.length > 0 && storageFiles.length === 0) throw new Error('Backup interrompido: há produtos, mas nenhuma imagem foi baixada.');
  const backup = {
    format: 'meu-vicio-backup-completo',
    version: 5,
    exportedAt: new Date().toISOString(),
    source: { provider: 'supabase', projectUrl: supabaseUrl, bucketId, imageCdnBaseUrl: process.env.NEXT_PUBLIC_IMAGE_CDN_BASE_URL || null },
    migrationManifest: {
      databaseTables: tableNames,
      storageBucket: bucketId,
      imageFolders: ['imagens/supabase/', 'imagens/cloudflare-r2/'],
      requiredEnvironmentVariables: ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_IMAGE_CDN_BASE_URL'],
      recreateBeforeGoLive: ['Auth users and passwords', 'Database RLS policies', 'Storage bucket policies', 'Vercel environment variables', 'Custom domain and scheduled backup credentials'],
      secretsIncluded: false,
    },
    records,
    storageFiles,
    imageReferences: Object.fromEntries(imageUrlsFrom(records)),
    warnings,
    auth: {
      users: auth.users,
      usersComplete: auth.complete,
      note: 'A lista sanitizada de usuários pode ser recriada no destino, mas senhas, sessões, tokens e fatores de autenticação nunca são exportados.',
    },
  };
  zipFiles['dados/catalogo.json'] = strToU8(JSON.stringify(backup, null, 2));
  zipFiles['LEIA-ME.txt'] = strToU8([
    'BACKUP COMPLETO - MEU VÍCIO',
    `Gerado em: ${backup.exportedAt}`,
    `Formato: versão ${backup.version}`,
    `Tabelas exportadas: ${Object.entries(records).map(([name, rows]) => `${name}=${rows.length}`).join(', ')}`,
    `Imagens incluídas: ${storageFiles.length} (${supabaseImages.files.length} do Supabase, ${remoteImages.files.length} do Cloudflare R2)`,
    `Usuários sanitizados: ${auth.users.length} (${auth.complete ? 'lista completa' : 'lista incompleta; recriar acessos'})`,
    warnings.length ? `Avisos: ${warnings.length}. Consulte dados/catalogo.json.` : 'Avisos: nenhum.',
    '',
    'Senhas, sessões, tokens, chaves secretas e políticas de segurança não são exportados.',
    'Antes de desligar a origem, importe o backup em um ambiente de teste e recrie os acessos.',
  ].join('\n'));
  await mkdir(outputDir, { recursive: true });
  const filePath = path.join(outputDir, filename);
  await writeFile(filePath, zipSync(zipFiles, { level: 6 }));
  const drive = await uploadToDrive(filePath);
  const email = await sendEmail(filePath, drive);
  console.log(JSON.stringify({ filePath, filename, drive, email, products: records.products.length, images: storageFiles.length, warnings: warnings.length }, null, 2));
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
