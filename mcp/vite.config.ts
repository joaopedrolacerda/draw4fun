import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vitest/config';

/** Os bytes do `.wasm` vão embutidos (src/assets.ts); esta referência embutiria tudo de novo. */
const dropWasmUrl: Plugin = {
  name: 'draw4fun-sem-url-do-wasm',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/pkg/draw4fun_core.js')) return null;
    return { code: code.replace("new URL('draw4fun_core_bg.wasm', import.meta.url)", 'undefined'), map: null };
  },
};

/** `import x from 'arquivo?base64'`: embute o arquivo no programa. */
const base64: Plugin = {
  name: 'draw4fun-base64',
  enforce: 'pre',
  load(id) {
    if (!id.endsWith('?base64')) return null;
    return `export default ${JSON.stringify(readFileSync(id.slice(0, -'?base64'.length)).toString('base64'))}`;
  },
};

// Sai um arquivo só, que roda com o Node sem instalar nada: `draw4fun-mcp.js` (local) ou, com
// `--mode http`, `draw4fun-mcp-http.js` (usado pelo servidor do site).
export default defineConfig(({ mode }) => ({
  plugins: [base64, dropWasmUrl],
  server: { fs: { allow: ['..'] } },
  ssr: { noExternal: true },
  build: {
    ssr: mode === 'http' ? 'src/http.ts' : 'src/main.ts',
    emptyOutDir: false,
    target: 'node22',
    rollupOptions: { output: { entryFileNames: mode === 'http' ? 'draw4fun-mcp-http.js' : 'draw4fun-mcp.js', codeSplitting: false } },
  },
  test: { include: ['src/**/*.test.ts'] },
}));
