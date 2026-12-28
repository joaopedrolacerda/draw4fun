import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { createAuthHandler } from './server/auth.ts';
import { handleNode } from './server/node.ts';

/** O login com Google no `npm run dev`: o mesmo código da produção, com as chaves do `.env.local`. */
function driveAuth(): Plugin {
  return {
    name: 'draw4fun-login',
    configureServer(server) {
      const env = loadEnv(server.config.mode, server.config.root, '');
      const handler = createAuthHandler({
        clientId: env.VITE_GOOGLE_CLIENT_ID?.trim() ?? '',
        clientSecret: env.GOOGLE_CLIENT_SECRET?.trim() ?? '',
      });
      server.middlewares.use((req, res, next) => {
        // Só o login: ler o corpo dos outros pedidos tiraria ele do Vite.
        if (!req.url?.startsWith('/api/')) return next();
        void handleNode(handler, req, res).then((handled) => {
          if (!handled) next();
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [svelte(), driveAuth()],
  server: {
    // O núcleo em WASM fica fora de src/ do ponto de vista do Rust: deixa o Vite ler a raiz do repositório.
    fs: { allow: ['..'] },
  },
  build: {
    // Os pedaços grandes são do Mermaid (layout ELK, KaTeX...), baixados só quando a janela
    // de diagrama abre; o pacote principal continua pequeno.
    chunkSizeWarningLimit: 1600,
  },
  test: {
    include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
    setupFiles: ['src/test/setup.ts'],
  },
});
