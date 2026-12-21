import crypto from 'node:crypto';

const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '';
const r2Endpoint = (process.env.R2_ENDPOINT || '').replace(/\/$/, '');
const r2Bucket = process.env.R2_BUCKET || 'meu-vicio-imagens';
const duplicatePaths = [
  "115da5f2-3a2b-4b1b-b2a5-88d2bdd901e5-img-2857.jpeg",
  "6daa8289-8da9-4864-85ff-0fc368efed03-img-2857.jpeg",
  "a2914db5-211c-432f-9eb1-90e30c7276b4-img-2857.jpeg",
  "b9175a6f-8dc4-4bec-9b26-06114f5a8277-img-2857.jpeg",
  "ea2fa7a2-ff84-4e85-b47f-6f081bb5d8e0-img-2857.jpeg",
  "f1ea5bc3-9540-4549-ba83-ddca0a3b22e9-img-2857.jpeg",
  "IMG_6879.jpeg",
  "WhatsApp Image 2026-12-10 at 11.56.22 (1).jpeg",
  "WhatsApp Image 2026-12-10 at 11.56.22.jpeg",
  "WhatsApp Image 2026-12-10 at 11.56.23 (1).jpeg",
  "WhatsApp Image 2026-12-10 at 11.56.23.jpeg",
  "WhatsApp Image 2026-12-10 at 12.02.18.jpeg",
  "products/02fe4317-6d96-4953-a311-871d4c0ef3a9.jpg",
  "products/03c55ff4-4455-40b0-ae6e-f2bce437e012.jpg",
  "products/03fc3ae2-224d-4dd0-a006-905995671679.jpg",
  "products/0c705cb7-099e-4847-979c-4238aade9db4.jpg",
  "products/1c234727-8e3a-4dff-bb70-dafb81f4633b.jpg",
  "products/1c752d81-d0d7-4dd7-b9dc-4bf0fa658e5a.jpg",
  "products/26073b71-cb95-4d21-a8b8-6c369befa5fd.jpg",
  "products/29490811-c69a-453e-903c-de5394b3da4f.jpg",
  "products/2b88ccb4-2f42-47fc-84c1-317b052aded5.jpg",
  "products/2d8c7993-24e4-42ab-b0ae-e37fb0198d31.jpg",
  "products/2e30d058-76cf-4e8b-9f9f-a9a3da6c6d3c.jpg",
  "products/3136fdd8-8953-4c4c-8791-3da3db1348c2.jpg",
  "products/314ca47a-9a75-40b5-8b67-a9fc3cc12780.jpg",
  "products/32f20c92-ea94-407d-b6ad-72db8c51e7ad.jpg",
  "products/3312dc49-4155-43bb-9b26-7f70e38a0f0d.jpg",
  "products/36a89b40-912b-445e-9386-02d54d27ba3a.jpg",
  "products/3a3b38e1-ea45-43a0-a7a6-31068ba135aa.jpg",
  "products/407e50e3-d086-4088-98d0-286b313f4a98.jpg",
  "products/40ccd1a7-de69-4c85-8b59-8fbe520a845e.jpg",
  "products/42213bf0-3d18-4c08-a34d-d1d310ff65e6.jpg",
  "products/460fe86a-4e8d-430d-889e-a9b8925fdd9b.jpg",
  "products/465f623c-17ac-44ff-9b56-cd9e430f7418.jpg",
  "products/472245a9-00ff-4842-90d7-6579854fdb0b.jpg",
  "products/4c5d9eb3-7716-45b9-8f24-fce2bf060e05.jpg",
  "products/4c97980e-6ddc-4c6c-afe8-73bd6b7ba5db.jpg",
  "products/4ca6778d-3f59-4ef1-a823-abb61e61711e.jpg",
  "products/4d5354da-28bb-4646-b69f-ec03e2b7eb40.jpg",
  "products/4e3f4b82-01a6-4b85-a825-7b8ea9ef037f.jpg",
  "products/51e47675-d035-4b90-a77f-0432d3a479ce.jpg",
  "products/5afaee88-570f-456f-98d8-48ba009be273.jpg",
  "products/5bf46212-475a-48b2-b4c4-696aef69e261.jpg",
  "products/5ce36d29-0ba2-40dc-840e-fb42091dbb68.jpg",
  "products/5fd4e317-adf5-4de8-9800-b427b954fe97.jpg",
  "products/64abcde7-444b-49c3-8df5-57c650a29d28.jpg",
  "products/668d5ffc-7d80-4344-9c21-353facc3e64f.jpg",
  "products/6a16b630-16a5-48b0-8355-2d49db7f0953.jpg",
  "products/6b1abd27000d5af21f42.jpg",
  "products/6b1abdde002220f523c9.jpg",
  "products/6b1abe040011d4d225f0.jpg",
  "products/6b1abe4f001b3f8f1a45.jpg",
  "products/6b1abe79002dabf9ea7f.jpg",
  "products/6b1abfc40021ef683f72.jpg",
  "products/6b1ac01e00196e8c3280.jpg",
  "products/6b1ac036001bdd5f3d77.jpg",
  "products/6b1ac05e0009a2dc7895.jpg",
  "products/6b1ac0850015787be417.jpg",
  "products/6b1ac0c8002135d999c7.jpg",
  "products/6b1ac0f90033510cd763.jpg",
  "products/6b1ac187003c44b83ac6.jpg",
  "products/6b1ac1b000248a80a3e5.jpg",
  "products/6b1ac1ef000803dde498.jpg",
  "products/6b1ac2ec003c86d20c51.jpg",
  "products/6b1ac30b003d820a3520.jpg",
  "products/6b1ac33a002e8d93045a.jpg",
  "products/6b1ac385003663378738.jpg",
  "products/6b1ac3c800197c9aa126.jpg",
  "products/6b1ac42300168e8423ce.jpg",
  "products/6b1ac44700207607150a.jpg",
  "products/6b1ac48800376fd0fa43.jpg",
  "products/6b1ac599000f868b82ca.jpg",
  "products/6b1ac5c90014efc2ecf6.jpg",
  "products/6b1ac5f3002063adc6fb.jpg",
  "products/6b1c23f900128892b9a2.jpg",
  "products/6b1c6c41003c1cba2078.jpg",
  "products/6b701309-3c84-4095-bc8e-df3650437cd9.jpg",
  "products/6fcf88f4-e278-4c0c-9580-6bb61597e7f0.jpg",
  "products/7124f57d-0009-468c-b2fc-d64f80907943.jpg",
  "products/718ffb92-020e-469c-a413-fb63b80a2733.jpg",
  "products/72e1ed9b-b9ae-4515-9bea-dea69c834b0d.jpg",
  "products/754b5341-185e-45c5-872e-5c1eb84db5b0.jpg",
  "products/76233bd8-7eb0-48f5-b5aa-d37cc895a71d.jpg",
  "products/78297e22-b593-4493-bbe1-642c0e838282.jpg",
  "products/7b3e98ac-599d-4cdc-ace7-21681df5f452.jpg",
  "products/8619bdf1-a6a3-49db-b538-ce91529c551f.jpg",
  "products/8771b041-61ad-4b39-98a8-758c10f89142.jpg",
  "products/91254ff4-7f5b-4e99-b71a-6a9916833f67.jpg",
  "products/954a8a2c-a911-475a-b2e9-20576ecfafc4.jpg",
  "products/95b3288e-16fc-426d-b616-60ed60a9a4b1.jpg",
  "products/9c28d999-8abb-4231-afa2-27ae9e626284.jpg",
  "products/9ee9a835-3927-4fb2-8cd5-7378a410a360.jpg",
  "products/a1b41fbc-01f1-4a4e-ac75-0893d7e91cec.jpg",
  "products/a5c1c681-a4c4-4ff6-87f9-35a1d60eaa16.jpg",
  "products/a6eb88bb-db42-4f66-ab1d-2d46cb5e2581.jpg",
  "products/a735f040-a0ae-4c3a-acd2-d633812ef21d.jpg",
  "products/a749377b-a761-4fb9-a0e0-c6ce1077bbfa.jpg",
  "products/ab019a9d-0668-498b-966d-0af46fe3159f.jpg",
  "products/ab273483-3491-403a-9432-010450bec1e4.jpg",
  "products/aca4aad0-30b4-420c-ad58-c31e01535fa2.jpg",
  "products/ad43bab0-0a57-47d5-a049-d79ba67569cc.jpg",
  "products/ae3ee986-cb14-41dd-8a3a-626e52384f6d.jpg",
  "products/afa2cabb-b5c6-4802-be0f-48489b80e0e5.jpg",
  "products/b4bcfc65-f3e0-453c-b0b5-ee765e5d0870.jpg",
  "products/b59815bf-4d9d-4256-9347-1e36caaf4773.jpg",
  "products/b78043f5-e439-40b4-aed1-2cb0e4c65478.jpg",
  "products/b88f1049-15c4-4863-9151-fd24781aba92.jpg",
  "products/ba16f765-9980-4631-8514-0247f2545a57.jpg",
  "products/ba7d7bf1-1d03-4365-b1bb-755010ff6436.jpg",
  "products/babb99c0-c6c0-4ea3-949a-5c52ba5cf3ef.jpg",
  "products/befc0e33-a4e6-49e8-a846-6d5aa79c6964.jpg",
  "products/bfe77ec5-195c-4799-bd83-055ff96daf2e.jpg",
  "products/bfea5f3b-938d-48a8-ad62-5f81b1ca4976.jpg",
  "products/c53c9e5d-69e9-4893-83ad-6ad983f1fa51.jpg",
  "products/c5d6a43d-504a-42c9-9b4b-1b0fb3650525.jpg",
  "products/c9920605-aadb-419f-b3ac-b8771d9bf4a2.jpg",
  "products/cc1c82c2-a7f9-436d-bf6c-c9da7bf370fb.jpg",
  "products/cf14abbe-4973-47f2-84f3-2201e950c169.jpg",
  "products/d3061bab-0116-4f65-9f8d-dbad96e3b6f2.jpg",
  "products/dbc40957-5909-463f-b1b5-a72688d7c49e.jpg",
  "products/e05767f2-6c1a-4b20-8f9d-812c7d634ae6.jpg",
  "products/e12e0d48-7743-4baa-813e-7e9849dae347.jpg",
  "products/e3aa6802-7f58-4467-a358-e662af69e6d2.jpg",
  "products/edb92660-7030-4120-bef6-017c57604380.jpg",
  "products/f0a7f94e-cf3c-4ad5-884d-271188532c4e.jpg",
  "products/f1448880-0e9a-459a-9be6-8599dc7e8345.jpg",
  "products/f1999ac3-8db3-462b-9168-5169f1834899.jpg",
  "products/f2fdbda5-7343-4ff6-a7d2-aa1888d6ea22.jpg",
  "products/f375c8ff-4531-490d-9ecb-5f22392f096e.jpg",
  "products/f52980be-9f3e-4a48-b08f-aa90ab8b444d.jpg",
  "products/f696ee36-6bee-4505-b6fd-604da0917c8b.jpg",
  "products/fac9a822-73af-4cf3-9977-32c4989757fb.jpg",
  "products/fd599cd6-1f3c-45dc-8001-8b58570c03e5.jpg",
  "products/ff60cf4e-8af9-498e-bfbe-5fdb914c7412.jpg",
  "products/ffabe2c6-f5f0-42cf-89e6-21d0051aa021.jpg"
];

function hmac(key, value) { return crypto.createHmac('sha256', key).update(value).digest(); }
function hash(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function encode(value) { return encodeURIComponent(value).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`); }

function createPresignedDeleteUrl(key, accessKeyId, secretAccessKey) {
  const endpoint = new URL(r2Endpoint);
  const now = new Date();
  const date = now.toISOString().replace(/[-:]/g, '').replace(/\\.\\d{3}Z$/, 'Z');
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
  const canonicalRequest = `DELETE\\n${canonicalUri}\\n${canonicalQuery}\\nhost:${endpoint.host}\\n\\nhost\\nUNSIGNED-PAYLOAD`;
  const stringToSign = `AWS4-HMAC-SHA256\\n${date}\\n${shortDate}/auto/s3/aws4_request\\n${hash(canonicalRequest)}`;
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

function storageKeyFromUrl(value) {
  if (typeof value !== 'string') return null;
  if (value.startsWith('/products/')) return null;
  try {
    const url = new URL(value);
    const path = url.pathname.replace(/^\//, '');
    if (url.hostname.endsWith('.r2.dev') || url.hostname.includes('r2.cloudflarestorage.com')) return path;
    const marker = '/storage/v1/object/';
    const index = url.pathname.indexOf(marker);
    if (index < 0) return null;
    const parts = url.pathname.slice(index + marker.length).split('/').filter(Boolean).map(decodeURIComponent);
    return parts.length >= 3 ? parts.slice(2).join('/') : null;
  } catch { return null; }
}

export default async function handler(request, response) {
  if (request.method !== 'POST') { response.status(405).json({ error: 'Método não permitido.' }); return; }
  const authorization = request.headers.authorization || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!token) { response.status(401).json({ error: 'Acesso administrativo necessário.' }); return; }
  try {
    await supabaseRequest('/auth/v1/user', token);
    const isAdmin = await supabaseRequest('/rest/v1/rpc/is_admin', token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (isAdmin !== true) { response.status(403).json({ error: 'Apenas administradores podem remover duplicatas.' }); return; }

    const products = await supabaseRequest('/rest/v1/products?select=image_url', token);
    const productImages = await supabaseRequest('/rest/v1/product_images?select=image_url', token);
    const referenced = new Set([...products, ...productImages].map((row) => storageKeyFromUrl(row.image_url)).filter(Boolean));
    const safeTargets = duplicatePaths.filter((path) => !referenced.has(path));
    const skipped = duplicatePaths.filter((path) => referenced.has(path));
    const body = typeof request.body === 'string' ? JSON.parse(request.body) : request.body || {};
    if (body.confirm !== 'DELETE_DUPLICATE_IMAGES_2026_12_19') {
      response.status(200).json({ dryRun: true, candidates: safeTargets.length, skippedReferenced: skipped.length, sample: safeTargets.slice(0, 10), note: 'Nenhum arquivo foi removido. A confirmação explícita é necessária.' });
      return;
    }

    const accessKeyId = process.env.R2_ACCESS_KEY_ID;
    const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
    if (!accessKeyId || !secretAccessKey || !r2Endpoint) throw new Error('Credenciais do Cloudflare ausentes no servidor.');
    const result = { dryRun: false, requested: safeTargets.length, deleted: 0, skippedReferenced: skipped.length, failed: [] };
    for (let index = 0; index < safeTargets.length; index += 6) {
      await Promise.all(safeTargets.slice(index, index + 6).map(async (key) => {
        try {
          const deletion = await fetch(createPresignedDeleteUrl(key, accessKeyId, secretAccessKey), { method: 'DELETE' });
          if (!deletion.ok) throw new Error(`Cloudflare respondeu ${deletion.status}`);
          result.deleted += 1;
        } catch (error) {
          result.failed.push({ key, reason: error instanceof Error ? error.message : String(error) });
        }
      }));
    }
    result.note = 'Foram removidas somente duplicatas não referenciadas do Cloudflare R2. Os arquivos originais do bucket Supabase foram preservados para backup.';
    response.status(200).json(result);
  } catch (error) {
    console.error('[cleanup-image-duplicates]', error);
    response.status(503).json({ error: error instanceof Error ? error.message : 'Não foi possível revisar as duplicatas.' });
  }
}

