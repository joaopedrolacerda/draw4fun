import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';

/**
 * O pacote do wasm-bindgen aponta para o `.wasm` ao lado dele; o plugin passa os bytes
 * (src/core.ts), então essa referência só embutiria o núcleo uma segunda vez.
 */
const dropWasmUrl: Plugin = {
  name: 'draw4fun-sem-url-do-wasm',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/pkg/draw4fun_core.js')) return null;
    const next = code.replace("new URL('draw4fun_core_bg.wasm', import.meta.url)", 'undefined');
    if (next === code) this.error('o wasm-bindgen mudou a referência ao .wasm: ajuste vite.config.ts');
    return { code: next, map: null };
  },
};

// O Obsidian carrega um `main.js` (CommonJS) e um `styles.css`: tudo vai embutido neles.
// `dist/` sai pronta para copiar para `.obsidian/plugins/draw4fun/`.
export default defineConfig({
  plugins: [dropWasmUrl, svelte({ compilerOptions: { css: 'injected' } })],
  resolve: { dedupe: ['svelte'] },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    target: 'chrome120',
    lib: { entry: 'src/main.ts', formats: ['cjs'], fileName: () => 'main.js', cssFileName: 'styles' },
    chunkSizeWarningLimit: 10000,
    rollupOptions: { external: ['obsidian'], output: { exports: 'default', codeSplitting: false } },
  },
});
