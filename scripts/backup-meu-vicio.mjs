import { createSign } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client, Query, Storage, TablesDB } from 'appwrite';
import { strToU8, zipSync } from 'fflate';

const required = ['APPWRITE_ENDPOINT', 'APPWRITE_PROJECT_ID', 'APPWRITE_API_KEY'];
for (const name of required) {
  if (!process.env[name]) throw new Error(`Variável obrigatória ausente: ${name}`);
}

const databaseId = process.env.APPWRITE_DATABASE_ID || 'meu-vicio';
const bucketId = process.env.APPWRITE_BUCKET_ID || 'meu-vicio-imagens';
const outputDir = path.resolve(process.env.BACKUP_OUTPUT_DIR || 'backup-output');
const today = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());
const filename = `backup-meu-vicio-completo-${today}.zip`;

const client = new Client()
  .setEndpoint(process.env.APPWRITE_ENDPOINT)
  .setProject(process.env.APPWRITE_PROJECT_ID)
  .setKey(process.env.APPWRITE_API_KEY);
const tables = new TablesDB(client);
const storage = new Storage(client);

async function listRows(tableId) {
  const all = [];
  for (let offset = 0; ; offset += 5000) {
    const result = await tables.listRows({
      databaseId,
      tableId,
      queries: [Query.limit(5000), Query.offset(offset)],
    });
    const rows = result.rows || [];
    all.push(...rows);
    if (rows.length < 5000) return all;
  }
}

async function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (Buffer.isBuffer(value)) return new Uint8Array(value);
  if (value && typeof value.arrayBuffer === 'function') return new Uint8Array(await value.arrayBuffer());
  throw new Error('Formato de arquivo retornado pelo Appwrite não reconhecido.');
}

async function listStorageFiles() {
  const files = [];
  const zipFiles = {};
  for (let offset = 0; ; offset += 100) {
    const result = await storage.listFiles({
      bucketId,
      queries: [Query.limit(100), Query.offset(offset)],
    });
    const entries = result.files || [];
    for (const file of entries) {
      const fileId = file.$id || file.id;
      if (!fileId) continue;
      const downloaded = await storage.getFileDownload({ bucketId, fileId });
      const bytes = await toBytes(downloaded);
      const safeName = String(file.name || fileId)
        .replace(/\\/g, '/')
        .replace(/^\/+/, '')
        .replace(/\.\./g, '_');
      zipFiles[`imagens/${fileId}-${safeName}`] = bytes;
      files.push({
        id: fileId,
        name: file.name || fileId,
        size: bytes.byteLength,
        contentType: file.mimeType || file.metadata?.mimetype || 'application/octet-stream',
      });
    }
    if (entries.length < 100) return { files, zipFiles };
  }
}

function base64Url(value) {
  return Buffer.from(value).toString('base64url');
}

async function getDriveToken() {
  const credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '{}');
  if (!credentials.client_email || !credentials.private_key) {
    throw new Error('Google Drive não configurado: informe GOOGLE_SERVICE_ACCOUNT_JSON.');
  }
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const claim = base64Url(JSON.stringify({
    iss: credentials.client_email,
    scope: 'https://www.googleapis.com/auth/drive.file',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = `${header}.${claim}`;
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned);
  const assertion = `${unsigned}.${signer.sign(credentials.private_key, 'base64url')}`;
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!response.ok) throw new Error(`Google Drive token recusado (${response.status}).`);
  const payload = await response.json();
  return payload.access_token;
}

async function uploadToDrive(filePath) {
  const folderId = process.env.GOOGLE_DRIVE_FOLDER_ID;
  if (!folderId) throw new Error('Google Drive não configurado: informe GOOGLE_DRIVE_FOLDER_ID.');
  const token = await getDriveToken();
  const content = await readFile(filePath);
  const metadata = { name: filename, parents: [folderId] };
  const boundary = `backup-${Date.now()}`;
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Type: application/zip\r\n\r\n`),
    content,
    Buffer.from(`\r\n--${boundary}--`),
  ]);
  const response = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  if (!response.ok) throw new Error(`Google Drive recusou o upload (${response.status}).`);
  return response.json();
}

async function getGmailToken() {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GMAIL_CLIENT_ID || '',
      client_secret: process.env.GMAIL_CLIENT_SECRET || '',
      refresh_token: process.env.GMAIL_REFRESH_TOKEN || '',
      grant_type: 'refresh_token',
    }),
  });
  if (!response.ok) throw new Error(`Gmail recusou a autenticação (${response.status}).`);
  const payload = await response.json();
  return payload.access_token;
}

function encodeHeader(value) {
  return `=?UTF-8?B?${Buffer.from(value).toString('base64')}?=`;
}

async function sendEmail(filePath, driveFile) {
  const sender = process.env.GMAIL_SENDER_EMAIL;
  const recipients = (process.env.BACKUP_RECIPIENTS || 'cardozoalmeidaguilherme@gmail.com,tileo123321@gmail.com')
    .split(',').map((value) => value.trim()).filter(Boolean);
  if (!process.env.GMAIL_CLIENT_ID || !process.env.GMAIL_CLIENT_SECRET || !process.env.GMAIL_REFRESH_TOKEN || !sender || !recipients.length) {
    throw new Error('E-mail não configurado: informe as credenciais OAuth do Gmail e GMAIL_SENDER_EMAIL.');
  }
  const token = await getGmailToken();
  const fileContent = await readFile(filePath);
  const canAttach = fileContent.byteLength <= 24 * 1024 * 1024;
  const attachment = canAttach ? fileContent.toString('base64') : '';
  const boundary = `backup-mail-${Date.now()}`;
  const parts = [
    `From: ${sender}`,
    `To: ${recipients.join(', ')}`,
    `Subject: ${encodeHeader(`Backup completo Meu Vício - ${today}`)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    canAttach
      ? `Backup completo gerado em ${today}. Arquivo salvo no Google Drive e anexado nesta mensagem.\n${driveFile.webViewLink || ''}`
      : `Backup completo gerado em ${today}. O arquivo excede o limite de anexo do Gmail e foi salvo no Google Drive.\n${driveFile.webViewLink || ''}`,
  ];
  if (canAttach) {
    parts.push(
      '',
      `--${boundary}`,
      `Content-Type: application/zip; name="${filename}"`,
      `Content-Disposition: attachment; filename="${filename}"`,
      'Content-Transfer-Encoding: base64',
      '',
      attachment,
    );
  }
  parts.push(`--${boundary}--`);
  const body = parts.join('\r\n');
  const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ raw: Buffer.from(body).toString('base64url') }),
  });
  if (!response.ok) throw new Error(`Gmail recusou o envio (${response.status}).`);
  return response.json();
}

async function main() {
  const tableNames = [
    'categories', 'category_sizes', 'products', 'product_sizes', 'orders', 'order_items',
    'loyalty_cards', 'loyalty_purchases', 'store_settings', 'stock_movements',
    'activity_logs', 'profiles',
  ];
  const records = {};
  for (const table of tableNames) records[table] = await listRows(table);
  const { files: storageFiles, zipFiles } = await listStorageFiles();
  if (records.products.length > 0 && storageFiles.length === 0) {
    throw new Error('O backup foi interrompido: há produtos, mas nenhuma imagem foi baixada.');
  }
  const backup = {
    format: 'meu-vicio-backup-completo',
    version: 3,
    exportedAt: new Date().toISOString(),
    source: { projectId: process.env.APPWRITE_PROJECT_ID, databaseId, bucketId },
    records,
    storageFiles,
    auth: { note: 'Senhas não são exportadas. Os usuários devem ser recriados ou redefinir a senha.' },
  };
  zipFiles['dados/catalogo.json'] = strToU8(JSON.stringify(backup, null, 2));
  zipFiles['LEIA-ME.txt'] = strToU8([
    'BACKUP COMPLETO - MEU VÍCIO',
    `Gerado em: ${backup.exportedAt}`,
    `Tabelas exportadas: ${Object.entries(records).map(([name, rows]) => `${name}=${rows.length}`).join(', ')}`,
    `Imagens exportadas: ${storageFiles.length}`,
    '',
    'As senhas dos usuários não podem ser exportadas.',
  ].join('\n'));
  await mkdir(outputDir, { recursive: true });
  const filePath = path.join(outputDir, filename);
  await writeFile(filePath, zipSync(zipFiles, { level: 6 }));
  const drive = await uploadToDrive(filePath);
  const email = await sendEmail(filePath, drive);
  console.log(JSON.stringify({ filePath, filename, drive, email, products: records.products.length, images: storageFiles.length }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
