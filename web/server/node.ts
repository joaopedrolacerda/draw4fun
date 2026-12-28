// Liga o tratador de login (Request/Response da web) ao servidor HTTP do Node. Serve à produção
// (`main.ts`) e ao `npm run dev` (plugin no `vite.config.ts`).
import type { IncomingMessage, ServerResponse } from 'node:http';

type Handler = (req: Request) => Promise<Response | null>;

function toRequest(req: IncomingMessage): Request {
  // O HTTPS termina antes daqui (no Railway); o protocolo de verdade vem neste cabeçalho.
  const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]?.trim() === 'https' ? 'https' : 'http';
  const headers = new Headers();
  for (const name of ['cookie', 'origin', 'x-draw4fun-link']) {
    const value = req.headers[name];
    if (typeof value === 'string') headers.set(name, value);
  }
  return new Request(new URL(req.url ?? '/', `${proto}://${req.headers.host ?? 'localhost'}`), { method: req.method ?? 'GET', headers });
}

/** Responde se a rota for do login; devolve `false` se não for. */
export async function handleNode(handler: Handler, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  let response: Response | null;
  try {
    response = await handler(toRequest(req));
  } catch (e) {
    console.error(e);
    response = new Response('{"error":"interno"}', { status: 500 });
  }
  if (!response) return false;
  res.statusCode = response.status;
  response.headers.forEach((value, name) => {
    if (name !== 'set-cookie') res.setHeader(name, value);
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) res.setHeader('Set-Cookie', cookies);
  res.end(await response.text());
  return true;
}
