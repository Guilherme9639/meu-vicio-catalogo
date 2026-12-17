import crypto from 'node:crypto';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://cfudtumkhiiexqnxlzpq.supabase.co';
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_cZwg2YTvqV6L4DagVWj4PA_sMT7JUQY';
const r2Endpoint = (process.env.R2_ENDPOINT || 'https://5644a154393193f029210f68fcea8668.r2.cloudflarestorage.com').replace(/\/$/, '');
const r2Bucket = process.env.R2_BUCKET || 'meu-vicio-imagens';
const imageCdnBaseUrl = (process.env.NEXT_PUBLIC_IMAGE_CDN_BASE_URL || 'https://pub-5cd3501821d247529a11c94681e19271.r2.dev').replace(/\/$/, '');

function hmac(key, value) {
  return crypto.createHmac('sha256', key).update(value).digest();
}

function hash(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function encode(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
}

function createPresignedPutUrl(key, accessKeyId, secretAccessKey) {
  const endpoint = new URL(r2Endpoint);
  const host = endpoint.host;
  const now = new Date();
  const date = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const shortDate = date.slice(0, 8);
  const credential = `${accessKeyId}/${shortDate}/auto/s3/aws4_request`;
  const canonicalUri = `/${encode(r2Bucket)}/${key.split('/').map(encode).join('/')}`;
  const query = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': credential,
    'X-Amz-Date': date,
    'X-Amz-Expires': '600',
    'X-Amz-SignedHeaders': 'host',
  });
  const canonicalQuery = [...query.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, value]) => `${encode(name)}=${encode(value)}`)
    .join('&');
  const canonicalHeaders = `host:${host}\n`;
  const canonicalRequest = `PUT\n${canonicalUri}\n${canonicalQuery}\n${canonicalHeaders}\nhost\nUNSIGNED-PAYLOAD`;
  const stringToSign = `AWS4-HMAC-SHA256\n${date}\n${shortDate}/auto/s3/aws4_request\n${hash(canonicalRequest)}`;
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, shortDate), 'auto'), 's3'), 'aws4_request');
  const signature = crypto.createHmac('sha256', signingKey).update(stringToSign).digest('hex');
  query.set('X-Amz-Signature', signature);
  return `${r2Endpoint}/${encode(r2Bucket)}/${key.split('/').map(encode).join('/')}?${[...query.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, value]) => `${encode(name)}=${encode(value)}`)
    .join('&')}`;
}

function safeFileName(value) {
  const extension = value.toLowerCase().match(/\.(jpe?g|png|webp)$/)?.[0] || '.jpg';
  const base = value
    .replace(/\.[^.]+$/, '')
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'produto';
  return `${base}${extension}`;
}

export default async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    response.status(405).json({ error: 'Método não permitido.' });
    return;
  }

  const authorization = request.headers.authorization || '';
  const accessToken = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!accessToken) {
    response.status(401).json({ error: 'Acesso administrativo necessário.' });
    return;
  }

  try {
    const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: supabaseKey, Authorization: `Bearer ${accessToken}` },
    });
    if (!userResponse.ok) {
      response.status(401).json({ error: 'Sessão administrativa inválida.' });
      return;
    }

    const body = typeof request.body === 'string' ? JSON.parse(request.body) : request.body || {};
    const contentType = typeof body.contentType === 'string' ? body.contentType : '';
    const originalName = typeof body.filename === 'string' ? body.filename : 'produto.jpg';
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) {
      response.status(400).json({ error: 'Formato de imagem não permitido.' });
      return;
    }

    const key = `products/${crypto.randomUUID()}-${safeFileName(originalName)}`;
    const accessKeyId = process.env.R2_ACCESS_KEY_ID;
    const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
    if (!accessKeyId || !secretAccessKey) {
      response.status(503).json({ error: 'Upload do Cloudflare ainda não foi configurado no servidor.' });
      return;
    }

    response.setHeader('Cache-Control', 'no-store');
    response.status(200).json({
      key,
      uploadUrl: createPresignedPutUrl(key, accessKeyId, secretAccessKey),
      publicUrl: `${imageCdnBaseUrl}/${key}`,
    });
  } catch (error) {
    console.error('[upload-image]', error);
    response.status(503).json({ error: 'Não foi possível preparar o upload da imagem.' });
  }
}
