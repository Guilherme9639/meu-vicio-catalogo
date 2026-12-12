export function optimizedAppwriteImageUrl(value: string, width = 640, height = 640) {
  try {
    const url = new URL(value);
    if (!url.pathname.endsWith('/view')) return value;
    url.pathname = url.pathname.replace(/\/view$/, '/preview');
    url.searchParams.set('width', String(width));
    url.searchParams.set('height', String(height));
    url.searchParams.set('quality', '78');
    url.searchParams.set('output', 'webp');
    return url.toString();
  } catch {
    return value;
  }
}
