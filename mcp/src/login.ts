// Acesso ao Drive para o MCP: login uma vez pelo navegador, voltando para este computador, e
// depois renovação automática. O acesso fica num arquivo que só o dono lê.
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const PORT = 8765;
const REDIRECT = `http://localhost:${PORT}/callback`;
const FILE = join(homedir(), '.config', 'draw4fun', 'mcp.json');
export const LOGIN_HINT = 'Rode "npm run login" na pasta mcp do draw4fun e tente de novo.';

interface Saved {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

async function google(form: Record<string, string>) {
  const res = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams(form), signal: AbortSignal.timeout(15_000) });
  return (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string };
}

export async function login(clientId: string, clientSecret: string): Promise<void> {
  if (!clientId || !clientSecret) throw new Error('Preencha VITE_GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET em web/.env.local.');
  const state = randomBytes(16).toString('hex');
  const verifier = randomBytes(32).toString('base64url');
  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', REDIRECT);
      if (url.pathname !== '/callback' || url.searchParams.get('state') !== state) return void res.writeHead(404).end();
      const value = url.searchParams.get('code');
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(value ? 'Pronto! Pode fechar esta aba e voltar para o Claude.' : 'O acesso não foi permitido.');
      clearTimeout(timer);
      server.close();
      if (value) resolve(value);
      else reject(new Error('O acesso não foi permitido no Google.'));
    });
    const timer = setTimeout(() => {
      server.close();
      reject(new Error('O login demorou mais de 5 minutos. Tente de novo.'));
    }, 300_000);
    server.on('error', reject);
    server.listen(PORT, 'localhost', () => {
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: REDIRECT,
        response_type: 'code',
        scope: SCOPE,
        access_type: 'offline',
        prompt: 'consent select_account',
        state,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      });
      console.log(`Abra este endereço no navegador e entre com a mesma conta do draw4fun:\n\nhttps://accounts.google.com/o/oauth2/v2/auth?${params}\n`);
    });
  });
  const got = await google({
    grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, client_secret: clientSecret, code_verifier: verifier,
  });
  if (!got.refresh_token) throw new Error(`O Google recusou o login (${got.error ?? 'sem resposta'}).`);
  if (!(got.scope ?? '').split(' ').includes(SCOPE)) throw new Error('Marque a permissão do Google Drive na tela do Google.');
  await mkdir(dirname(FILE), { recursive: true, mode: 0o700 });
  await writeFile(`${FILE}.novo`, JSON.stringify({ clientId, clientSecret, refreshToken: got.refresh_token } satisfies Saved), { mode: 0o600 });
  await rename(`${FILE}.novo`, FILE);
  console.log('Login feito. O Claude já pode usar os seus quadros.');
}

/** Devolve o token de acesso, renovando quando precisa. */
export function tokenSource(): (renew?: boolean) => Promise<string> {
  let current: { token: string; until: number } | null = null;
  return async (renew = false) => {
    if (!renew && current && Date.now() < current.until) return current.token;
    let saved: Saved;
    try {
      saved = JSON.parse(await readFile(FILE, 'utf8')) as Saved;
    } catch {
      throw new Error(`O draw4fun ainda não está ligado ao Google Drive. ${LOGIN_HINT}`);
    }
    const got = await google({
      grant_type: 'refresh_token', refresh_token: saved.refreshToken, client_id: saved.clientId, client_secret: saved.clientSecret,
    });
    if (got.error === 'invalid_grant') throw new Error(`O Google encerrou o acesso. ${LOGIN_HINT}`);
    if (!got.access_token) throw new Error(`O Google não renovou o acesso (${got.error ?? 'sem resposta'}).`);
    current = { token: got.access_token, until: Date.now() + ((got.expires_in ?? 3600) - 60) * 1000 };
    return current.token;
  };
}
