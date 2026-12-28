// `draw4fun-mcp.js login` entra com Google; sem argumento, atende o Claude pela entrada padrão.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { DriveApi } from '../../web/src/lib/drive/api';
import { ready } from './assets';
import { login, tokenSource } from './login';
import { createServer } from './server';

try {
  if (process.argv[2] === 'login') {
    await login(process.env.VITE_GOOGLE_CLIENT_ID?.trim() ?? '', process.env.GOOGLE_CLIENT_SECRET?.trim() ?? '');
  } else {
    await ready();
    await createServer(new DriveApi(tokenSource())).connect(new StdioServerTransport());
  }
} catch (e) {
  // A saída padrão é do protocolo: aviso vai pela de erro.
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
