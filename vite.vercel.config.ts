import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/postcss';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, '');
  const appwriteEndpoint = env.NEXT_PUBLIC_APPWRITE_ENDPOINT || 'https://nyc.cloud.appwrite.io/v1';
  const appwriteProjectId = '6b1ca364000132a61a05';
  return {
    resolve: { alias: { '@': root } },
    css: { postcss: { plugins: [tailwindcss()] } },
    define: {
      'process.env.NEXT_PUBLIC_SUPABASE_URL': JSON.stringify(env.NEXT_PUBLIC_SUPABASE_URL || env.VITE_SUPABASE_URL || ''),
      'process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY || ''),
      'process.env.NEXT_PUBLIC_BACKEND': JSON.stringify(env.NEXT_PUBLIC_BACKEND || 'appwrite'),
      'process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT': JSON.stringify(appwriteEndpoint),
      'process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID': JSON.stringify(appwriteProjectId),
      'process.env.NEXT_PUBLIC_ADMIN_EMAILS': JSON.stringify(env.NEXT_PUBLIC_ADMIN_EMAILS || ''),
    },
    plugins: [react()],
    build: { outDir: 'dist-vercel', emptyOutDir: true },
  };
});
