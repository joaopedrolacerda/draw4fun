import { describe, expect, it, vi } from 'vitest';
import { boardFromJson, newBoard } from '../src/lib/core';
import { createAuthHandler, DRIVE_SCOPE } from './auth';
import { withoutDeleted } from './share';

const SITE = 'https://quadro.exemplo';
const KEY = 'chave-do-link-0123456789';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** Google de mentira: uma conta conectada e um arquivo. */
async function setup() {
  const file = { name: 'Plano.draw4fun', trashed: false, appProperties: { draw4funLink: KEY } as Record<string, string>, content: '{"elements":[]}' };
  const google = { refresh: 200, file: 200 };
  const urls: string[] = [];
  const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    if (url.includes('/token')) {
      const form = init?.body as URLSearchParams;
      if (form.get('grant_type') === 'authorization_code') return json({ refresh_token: 'refresh-secreto', scope: DRIVE_SCOPE });
      return google.refresh === 200 ? json({ access_token: 'a' }) : json({ error: google.refresh === 400 ? 'invalid_grant' : 'x' }, google.refresh);
    }
    if (google.file !== 200) return json({}, google.file);
    return url.includes('alt=media') ? new Response(file.content) : json(file);
  }) as unknown as typeof fetch;
  const handler = createAuthHandler({ clientId: 'c', clientSecret: 's', fetch: fetchFn });
  const call = async (method: string, path: string, headers: Record<string, string> = {}) => {
    const res = await handler(new Request(`${SITE}/api/auth/${path}`, { method, headers: { origin: SITE, ...headers } }));
    if (!res) throw new Error('sem resposta');
    return res;
  };
  const start = await call('GET', 'login');
  const state = new URL(start.headers.get('Location') ?? '').searchParams.get('state');
  const back = await call('GET', `callback?code=1&state=${state}`, { cookie: `d4f_estado=${state}` });
  const session = back.headers.getSetCookie().find((c) => c.startsWith('d4f_sessao='))?.split(';')[0] ?? '';
  const share = async (cookie = session, id = 'arquivo1', key = KEY) => call('POST', `share?file=${id}&key=${key}`, { cookie });
  const open = (link: string) => call('POST', 'shared', { 'x-draw4fun-link': link });
  const { link } = (await (await share()).json()) as { link: string };
  return { file, google, urls, call, share, open, link, session };
}

describe('link só para ver', () => {
  it('abre o quadro sem login e não entrega o acesso', async () => {
    const t = await setup();
    const res = await t.open(t.link);
    expect(await res.json()).toEqual({ name: 'Plano', json: '{"elements":[]}' });
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(Buffer.from(t.link, 'base64url').toString()).not.toMatch(/refresh-secreto|arquivo1/);
    expect(t.urls.filter((u) => u.includes('/files/')).every((u) => u.includes('/files/arquivo1?'))).toBe(true);
  });

  it('para quando é desligado, trocado, ou o quadro vai para a lixeira', async () => {
    const t = await setup();
    t.file.appProperties = {};
    expect((await t.open(t.link)).status).toBe(404);
    t.file.appProperties = { draw4funLink: 'outra-chave-0123456789' };
    expect((await t.open(t.link)).status).toBe(404);
    t.file.appProperties = { draw4funLink: KEY };
    t.file.trashed = true;
    expect((await t.open(t.link)).status).toBe(404);
    expect(t.urls.some((u) => u.includes('alt=media'))).toBe(false);
  });

  it('acesso cancelado ou arquivo sumido é definitivo; Google fora do ar é passageiro', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = await setup();
    t.google.refresh = 400;
    expect((await t.open(t.link)).status).toBe(404);
    t.google.refresh = 500;
    expect((await t.open(t.link)).status).toBe(502);
    t.google.refresh = 200;
    t.google.file = 404;
    expect((await t.open(t.link)).status).toBe(404);
    t.google.file = 500;
    expect((await t.open(t.link)).status).toBe(502);
    vi.restoreAllMocks();
  });

  it('link e cookie não servem um no lugar do outro, nem mexidos', async () => {
    const t = await setup();
    expect((await t.open(t.session.split('=')[1] ?? '')).status).toBe(404);
    expect((await t.open(`${t.link.slice(0, -4)}AAAA`)).status).toBe(404);
    expect((await t.open('')).status).toBe(404);
    expect((await t.call('POST', 'token', { cookie: `d4f_sessao=${t.link}` })).status).toBe(401);
  });

  it('só cria link quem está conectado, pelo próprio site, com pedido válido', async () => {
    const t = await setup();
    expect((await t.share('')).status).toBe(401);
    expect((await t.share(t.session, '..%2Fabout')).status).toBe(400);
    expect((await t.share(t.session, 'arquivo1', '')).status).toBe(400);
    expect((await t.call('POST', 'share?file=arquivo1', { cookie: t.session, origin: 'https://outro.exemplo' })).status).toBe(403);
  });

  it('não mostra o que foi apagado, nem as imagens apagadas', () => {
    const board = newBoard();
    const text = board.addText(0, 0, 'segredo apagado', 24, 100, 30, '#000');
    const gone = board.addImage(0, 0, 10, 10, 'img1', 'image/png', 'QUFB');
    const kept = board.addImage(0, 0, 10, 10, 'img2', 'image/png', 'QkJC');
    board.remove(text);
    board.remove(gone);
    const out = withoutDeleted(board.toJson());
    expect(out).not.toMatch(/segredo|QUFB/);
    const copy = boardFromJson(out);
    expect(copy.visibleIds()).toEqual([kept]);
    expect(copy.fileDataUrl('img2')).toContain('QkJC');
  });
});
