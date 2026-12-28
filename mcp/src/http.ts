// O mesmo MCP, atendido pelo servidor do site (`web/server/oauth.ts` cuida de quem pode entrar).
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { DriveApi, type DriveLike } from '../../web/src/lib/drive/api';
import { ready } from './assets';
import { createServer } from './server';

/** Cada pedido tem o seu servidor: nada de uma pessoa sobra para a outra. */
export async function handleMcp(
  req: Request,
  getToken: (renew?: boolean) => Promise<string>,
  drive: DriveLike = new DriveApi(getToken),
): Promise<Response> {
  await ready();
  const server = createServer(drive);
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  // O tipo do SDK não combina com `exactOptionalPropertyTypes`.
  await server.connect(transport as Parameters<typeof server.connect>[0]);
  try {
    return await transport.handleRequest(req);
  } finally {
    await server.close();
  }
}
