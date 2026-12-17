import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/postcss';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, '');
  // Production is now backed by the migrated Supabase project. The publishable
  // key is intended for browser use; table and storage policies enforce access.
  const supabaseUrl = 'https://cfudtumkhiiexqnxlzpq.supabase.co';
  const supabasePublishableKey = 'sb_publishable_cZwg2YTvqV6L4DagVWj4PA_sMT7JUQY';
  const imageCdnBaseUrl = env.NEXT_PUBLIC_IMAGE_CDN_BASE_URL || 'https://pub-5cd3501821d247529a11c94681e19271.r2.dev';
  return {
    resolve: { alias: { '@': root } },
    css: { postcss: { plugins: [tailwindcss()] } },
    define: {
      'process.env.NEXT_PUBLIC_SUPABASE_URL': JSON.stringify(supabaseUrl),
      'process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(supabasePublishableKey),
      'process.env.NEXT_PUBLIC_BACKEND': JSON.stringify('supabase'),
      'process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT': JSON.stringify(''),
      'process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID': JSON.stringify(''),
      'process.env.NEXT_PUBLIC_ADMIN_EMAILS': JSON.stringify(env.NEXT_PUBLIC_ADMIN_EMAILS || ''),
      'process.env.NEXT_PUBLIC_IMAGE_CDN_BASE_URL': JSON.stringify(imageCdnBaseUrl),
    },
    plugins: [react()],
    build: { outDir: 'dist-vercel', emptyOutDir: true },
  };
});
