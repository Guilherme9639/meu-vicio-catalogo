import { spawn } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_PUBLISHABLE_KEY;
const r2Endpoint = process.env.R2_ENDPOINT;
const r2AccessKeyId = process.env.R2_ACCESS_KEY_ID;
const r2SecretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
const r2Bucket = process.env.R2_BUCKET || 'meu-vicio-imagens';
const apply = process.env.R2_APPLY === '1';

for (const [name, value] of Object.entries({
  SUPABASE_URL: supabaseUrl,
  SUPABASE_PUBLISHABLE_KEY: supabaseKey,
  R2_ENDPOINT: r2Endpoint,
  R2_ACCESS_KEY_ID: r2AccessKeyId,
  R2_SECRET_ACCESS_KEY: r2SecretAccessKey,
})) {
  if (!value) throw new Error(`Variável obrigatória ausente: ${name}`);
}

const db = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false } });
const endpoint = new URL(r2Endpoint);

function encodedPath(key) {
  return `/${key.split('/').map((part) => encodeURIComponent(part)).join('/')}`;
}

async function r2Request(method, key, body, contentType) {
  const path = encodedPath(key);
  const url = `${endpoint.origin}/${r2Bucket}${path}`;
  await new Promise((resolve, reject) => {
    const child = spawn('curl.exe', [
      '--silent',
      '--show-error',
      '--fail',
      '--retry', '3',
      '--retry-all-errors',
      '--retry-delay', '1',
      '--request', method,
      '--aws-sigv4', 'aws:amz:auto:s3',
      '--user', `${r2AccessKeyId}:${r2SecretAccessKey}`,
      '--header', `Content-Type: ${contentType}`,
      '--data-binary', '@-',
      url,
    ], { windowsHide: true });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`R2 recusou ${key}: ${stderr.trim() || `curl saiu com código ${code}`}`));
    });
    child.stdin.end(body);
  });
}

async function listFiles(path = '') {
  const files = [];
  for (let offset = 0; ; offset += 1000) {
    const result = await db.storage.from(r2Bucket).list(path, { limit: 1000, offset });
    if (result.error) throw result.error;
    for (const file of result.data || []) {
      const childPath = path ? `${path}/${file.name}` : file.name;
      if (file.id === null && file.metadata === null) {
        files.push(...await listFiles(childPath));
      } else {
        files.push({ ...file, name: childPath });
      }
    }
    if (!result.data || result.data.length < 1000) return files;
  }
}

async function main() {
  const files = await listFiles();
  const report = { apply, bucket: r2Bucket, total: files.length, uploaded: 0, skipped: 0, failed: [] };
  const uploadOne = async (file) => {
    const key = String(file.name || '').replace(/^\/+/, '');
    if (!key) return;
    const publicUrl = db.storage.from(r2Bucket).getPublicUrl(key).data.publicUrl;
    const response = await fetch(publicUrl);
    if (!response.ok) {
      report.failed.push({ key, reason: `Supabase respondeu ${response.status}` });
      return;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const contentType = file.metadata?.mimetype || 'application/octet-stream';
    if (apply) {
      try {
        await r2Request('PUT', key, bytes, contentType);
        report.uploaded += 1;
      } catch (error) {
        report.failed.push({ key, reason: error instanceof Error ? error.message : String(error) });
      }
    } else {
      report.skipped += 1;
    }
  };
  for (let index = 0; index < files.length; index += 6) {
    await Promise.all(files.slice(index, index + 6).map(uploadOne));
  }
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
