// Produção: atende o login e o MCP remoto em 127.0.0.1:8081 e mantém o Caddy (site e porta pública) como
// processo filho. Se um dos dois cair, o contêiner cai junto e o Railway o reinicia.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createAuthHandler } from './auth.ts';
import { handleNode } from './node.ts';
import type { McpHandler } from './oauth.ts';

const clientId = process.env.VITE_GOOGLE_CLIENT_ID?.trim() ?? '';
const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() ?? '';
if (!clientId || !clientSecret) console.warn('Faltam VITE_GOOGLE_CLIENT_ID ou GOOGLE_CLIENT_SECRET: o login com Google não vai funcionar.');

// Gerado por `mcp/` no Dockerfile, com o núcleo dentro.
const { handleMcp } = (await import(new URL('../mcp/draw4fun-mcp-http.js', import.meta.url).href)) as { handleMcp: McpHandler };
const handler = createAuthHandler({ clientId, clientSecret, mcp: handleMcp });
createServer((req, res) => {
  void handleNode(handler, req, res).then((handled) => {
    if (!handled) res.writeHead(404).end();
  });
}).listen(8081, '127.0.0.1');

const caddy = spawn('caddy', ['run', '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile'], { stdio: 'inherit' });
caddy.on('error', (e) => {
  console.error('O Caddy não abriu', e);
  process.exit(1);
});
caddy.on('exit', (code) => process.exit(code ?? 1));
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => caddy.kill(signal));
