function imageCdnBaseUrl() {
  const value = process.env.NEXT_PUBLIC_IMAGE_CDN_BASE_URL || '';
  return value.replace(/\/+$/, '');
}

function supabaseObjectPath(value: string) {
  try {
    const url = new URL(value);
    const marker = '/storage/v1/object/public/meu-vicio-imagens/';
    const markerIndex = url.pathname.indexOf(marker);
    if (markerIndex === -1) return null;
    const path = url.pathname.slice(markerIndex + marker.length);
    return path ? decodeURIComponent(path) : null;
  } catch {
    return null;
  }
}

/**
 * Returns the Cloudflare R2/CDN URL when the migration is enabled.
 * Until the CDN base is configured, the original public URL is preserved so
 * a partial migration can never make a product image disappear.
 */
export function optimizedAppwriteImageUrl(value: string, width = 640, height = 640) {
  void width;
  void height;
  if (!value) return value;
  const baseUrl = imageCdnBaseUrl();
  const objectPath = supabaseObjectPath(value);
  if (!baseUrl || !objectPath) return value;
  const encodedPath = objectPath.split('/').map(encodeURIComponent).join('/');
  try {
    const original = new URL(value);
    return `${baseUrl}/${encodedPath}${original.search}${original.hash}`;
  } catch {
    return `${baseUrl}/${encodedPath}`;
  }
}

export const optimizedImageUrl = optimizedAppwriteImageUrl;
