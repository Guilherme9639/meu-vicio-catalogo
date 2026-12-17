import { createHash, createHmac } from 'node:crypto';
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
const encoder = new TextEncoder();

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function hmac(key, value) {
  return createHmac('sha256', key).update(value).digest();
}

function encodedPath(key) {
  return `/${key.split('/').map((part) => encodeURIComponent(part)).join('/')}`;
}

async function r2Request(method, key, body, contentType) {
  const path = encodedPath(key);
  const payloadHash = sha256(body);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '').replace('Z', 'Z');
  const shortDate = amzDate.slice(0, 8);
  const canonicalHeaders = `content-type:${contentType}\nhost:${endpoint.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = [method, path, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${shortDate}/auto/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest)].join('\n');
  const dateKey = hmac(`AWS4${r2SecretAccessKey}`, shortDate);
  const regionKey = hmac(dateKey, 'auto');
  const serviceKey = hmac(regionKey, 's3');
  const signingKey = hmac(serviceKey, 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');
  const authorization = `AWS4-HMAC-SHA256 Credential=${r2AccessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const response = await fetch(`${endpoint.origin}/${r2Bucket}${path}`, {
    method,
    headers: {
      Authorization: authorization,
      'Content-Type': contentType,
      'Host': endpoint.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    },
    body,
  });
  if (!response.ok) throw new Error(`R2 recusou ${key}: ${response.status} ${await response.text()}`);
}

async function listFiles() {
  const files = [];
  for (let offset = 0; ; offset += 1000) {
    const result = await db.storage.from(r2Bucket).list('', { limit: 1000, offset });
    if (result.error) throw result.error;
    files.push(...(result.data || []));
    if (!result.data || result.data.length < 1000) return files;
  }
}

async function main() {
  const files = await listFiles();
  const report = { apply, bucket: r2Bucket, total: files.length, uploaded: 0, skipped: 0, failed: [] };
  for (const file of files) {
    const key = String(file.name || '').replace(/^\/+/, '');
    if (!key) continue;
    const publicUrl = db.storage.from(r2Bucket).getPublicUrl(key).data.publicUrl;
    const response = await fetch(publicUrl);
    if (!response.ok) {
      report.failed.push({ key, reason: `Supabase respondeu ${response.status}` });
      continue;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const contentType = file.metadata?.mimetype || 'application/octet-stream';
    if (apply) {
      await r2Request('PUT', key, bytes, contentType);
      report.uploaded += 1;
    } else {
      report.skipped += 1;
    }
  }
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
