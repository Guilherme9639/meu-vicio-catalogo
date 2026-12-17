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
 * Keep the URL stored for the product unchanged.
 *
 * Images already migrated to R2 are stored with their R2 URL. New uploads
 * may still be in Supabase, so rewriting every Supabase URL to the R2 CDN
 * would point the catalog to an object that does not exist there yet.
 */
export function optimizedAppwriteImageUrl(value: string, width = 640, height = 640) {
  void width;
  void height;
  return value;
}

export const optimizedImageUrl = optimizedAppwriteImageUrl;
