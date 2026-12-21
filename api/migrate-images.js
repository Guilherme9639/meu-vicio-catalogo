import crypto from 'node:crypto';

const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://cfudtumkhiiexqnxlzpq.supabase.co').replace(/\/$/, '');
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_cZwg2YTvqV6L4DagVWj4PA_sMT7JUQY';
const r2Endpoint = (process.env.R2_ENDPOINT || 'https://5644a154393193f029210f68fcea8668.r2.cloudflarestorage.com').replace(/\/$/, '');
const r2Bucket = process.env.R2_BUCKET || 'meu-vicio-imagens';
const imageCdnBaseUrl = (process.env.NEXT_PUBLIC_IMAGE_CDN_BASE_URL || 'https://pub-5cd3501821d247529a11c94681e19271.r2.dev').replace(/\/$/, '');
const bucket = process.env.SUPABASE_BUCKET_ID || 'meu-vicio-imagens';

function hmac(key, value) { return crypto.createHmac('sha256', key).update(value).digest(); }
function hash(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function encode(value) { return encodeURIComponent(value).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`); }

function createPresignedPutUrl(key, accessKeyId, secretAccessKey) {
  const endpoint = new URL(r2Endpoint);
  const now = new Date();
  const date = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const shortDate = date.slice(0, 8);
  const credential = `${accessKeyId}/${shortDate}/auto/s3/aws4_request`;
  const canonicalUri = `/${encode(r2Bucket)}/${key.split('/').map(encode).join('/')}`;
  const query = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': credential,
    'X-Amz-Date': date,
    'X-Amz-Expires': '900',
    'X-Amz-SignedHeaders': 'host',
  });
  const canonicalQuery = [...query.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([name, value]) => `${encode(name)}=${encode(value)}`).join('&');
  const canonicalRequest = `PUT\n${canonicalUri}\n${canonicalQuery}\nhost:${endpoint.host}\n\nhost\nUNSIGNED-PAYLOAD`;
  const stringToSign = `AWS4-HMAC-SHA256\n${date}\n${shortDate}/auto/s3/aws4_request\n${hash(canonicalRequest)}`;
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, shortDate), 'auto'), 's3'), 'aws4_request');
  query.set('X-Amz-Signature', crypto.createHmac('sha256', signingKey).update(stringToSign).digest('hex'));
  return `${r2Endpoint}/${encode(r2Bucket)}/${key.split('/').map(encode).join('/')}?${[...query.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([name, value]) => `${encode(name)}=${encode(value)}`).join('&')}`;
}

async function supabaseRequest(path, token, init = {}) {
  const response = await fetch(`${supabaseUrl}${path}`, {
    ...init,
    headers: { apikey: supabaseKey, Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) throw new Error(`Supabase ${response.status}: ${typeof data === 'string' ? data.slice(0, 180) : JSON.stringify(data).slice(0, 180)}`);
  return data;
}

async function listFiles(token, prefix = '') {
  const data = await supabaseRequest(`/storage/v1/object/list/${encode(bucket)}`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefix, limit: 1000, offset: 0, sortBy: { column: 'name', order: 'asc' } }),
  });
  const files = [];
  for (const item of data || []) {
    const key = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.id === null || item.metadata === null) files.push(...await listFiles(token, key));
    else files.push({ ...item, name: key });
  }
  return files;
}

function storageKeyFromUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (!url.hostname.endsWith('.supabase.co')) return null;
    const marker = '/storage/v1/object/';
    const index = url.pathname.indexOf(marker);
    if (index < 0) return null;
    const parts = url.pathname.slice(index + marker.length).split('/').filter(Boolean).map(decodeURIComponent);
    if (parts.length < 3 || parts[1] !== bucket) return null;
    return parts.slice(2).join('/');
  } catch { return null; }
}

function cdnUrl(key) { return `${imageCdnBaseUrl}/${key.split('/').map(encodeURIComponent).join('/')}`; }

async function uploadFile(file, token) {
  const key = String(file.name || '').replace(/^\/+/, '');
  const publicUrl = `${supabaseUrl}/storage/v1/object/public/${encodeURIComponent(bucket)}/${key.split('/').map(encodeURIComponent).join('/')}`;
  const source = await fetch(publicUrl, { headers: { apikey: supabaseKey, Authorization: `Bearer ${token}` } });
  if (!source.ok) throw new Error(`origem respondeu ${source.status}`);
  const bytes = Buffer.from(await source.arrayBuffer());
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  if (!accessKeyId || !secretAccessKey) throw new Error('credenciais do Cloudflare ausentes no servidor');
  const target = await fetch(createPresignedPutUrl(key, accessKeyId, secretAccessKey), {
    method: 'PUT',
    headers: { 'Content-Type': file.metadata?.mimetype || source.headers.get('content-type') || 'application/octet-stream' },
    body: bytes,
  });
  if (!target.ok) throw new Error(`Cloudflare respondeu ${target.status}`);
  return { key, bytes: bytes.length };
}

async function updateImageReferences(token, table, rows) {
  let updated = 0;
  const failed = [];
  for (const row of rows || []) {
    const key = storageKeyFromUrl(row.image_url);
    if (!key) continue;
    const result = await fetch(`${supabaseUrl}/rest/v1/${table}?id=eq.${encodeURIComponent(row.id)}`, {
      method: 'PATCH',
      headers: { apikey: supabaseKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ image_url: cdnUrl(key) }),
    });
    if (!result.ok) failed.push({ table, id: row.id, reason: `Supabase ${result.status}` });
    else updated += 1;
  }
  return { updated, failed };
}

export default async function handler(request, response) {
  if (request.method !== 'POST') { response.status(405).json({ error: 'Método não permitido.' }); return; }
  const authorization = request.headers.authorization || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!token) { response.status(401).json({ error: 'Acesso administrativo necessário.' }); return; }
  try {
    await supabaseRequest('/auth/v1/user', token);
    const isAdmin = await supabaseRequest('/rest/v1/rpc/is_admin', token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (isAdmin !== true) { response.status(403).json({ error: 'Apenas administradores podem migrar imagens.' }); return; }
    const body = typeof request.body === 'string' ? JSON.parse(request.body) : request.body || {};
    const mode = body.mode || 'upload';
    const files = await listFiles(token);
    if (mode === 'upload') {
      const offset = Math.max(0, Number(body.offset) || 0);
      const limit = Math.min(25, Math.max(1, Number(body.limit) || 20));
      const batch = files.slice(offset, offset + limit);
      const result = { mode, offset, total: files.length, processed: 0, uploadedBytes: 0, failed: [] };
      for (const file of batch) {
        try { const uploaded = await uploadFile(file, token); result.uploadedBytes += uploaded.bytes; result.processed += 1; }
        catch (error) { result.failed.push({ key: file.name, reason: error instanceof Error ? error.message : String(error) }); }
      }
      result.nextOffset = offset + batch.length;
      result.done = result.nextOffset >= files.length;
      response.status(200).json(result);
      return;
    }
    if (mode === 'finalize') {
      const products = await supabaseRequest('/rest/v1/products?select=id,image_url', token);
      const productResult = await updateImageReferences(token, 'products', products);
      let additionalResult = { updated: 0, failed: [] };
      try {
        const additional = await supabaseRequest('/rest/v1/product_images?select=id,image_url', token);
        additionalResult = await updateImageReferences(token, 'product_images', additional);
      } catch { /* tabela opcional */ }
      response.status(200).json({ mode, files: files.length, productsUpdated: productResult.updated, additionalImagesUpdated: additionalResult.updated, failed: [...productResult.failed, ...additionalResult.failed] });
      return;
    }
    response.status(400).json({ error: 'Modo inválido.' });
  } catch (error) {
    console.error('[migrate-images]', error);
    response.status(503).json({ error: error instanceof Error ? error.message : 'Não foi possível migrar as imagens.' });
  }
}
