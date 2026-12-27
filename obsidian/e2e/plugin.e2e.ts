// Roda o dist/main.js no Chrome instalado, com a API do Obsidian imitada. Antes: `npm run build`.
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser, type Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const fixture = read('../../fixtures/sample-board.json');
// Regras parecidas com as do Obsidian, para provar que não entram no quadro.
const hostileCss = `body{margin:0;display:flex;height:600px} .workspace-leaf-content{flex:1;height:100%;min-width:0} .view-content{height:100%;padding:20px}
  button:not(.clickable-icon){background:rgb(255,0,0);box-shadow:0 0 9px red}`;

let server: Server;
let browser: Browser;
let page: Page;
let errors: string[];

beforeAll(async () => {
  server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end('<!doctype html><body><button id="fora">fora</button><input id="busca"></body>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  browser = await chromium.launch({ channel: 'chrome' });
});
afterAll(async () => {
  await browser?.close();
  server?.close();
});

beforeEach(async () => {
  errors = [];
  page = await browser.newPage({ viewport: { width: 1600, height: 600 } });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  await page.addStyleTag({ content: hostileCss });
  await page.addStyleTag({ content: read('../dist/styles.css') });
  await page.addScriptTag({ content: read('./fakeObsidian.js') });
  await page.addScriptTag({ content: read('../dist/main.js') });
  await page.evaluate(async () => {
    const w = window as any;
    const Plugin = w.module.exports.default ?? w.module.exports;
    await new Plugin().onload();
  });
});
afterEach(async () => {
  await page.close();
  expect(errors).toEqual([]);
});

const open = async (path: string, data: string): Promise<void> => {
  await page.evaluate(async ([p, d]) => {
    const { fake } = window as any;
    fake.files.set(p, d);
    await fake.open(p);
  }, [path, data] as const);
  await page.waitForTimeout(300);
};
const file = (path: string): Promise<string> => page.evaluate((p) => (window as any).fake.files.get(p), path);
const writes = (): Promise<string[]> => page.evaluate(() => (window as any).fake.writes);
const alive = async (path: string): Promise<{ kind?: string; type?: string }[]> => {
  const raw = await file(path);
  return raw === '' ? [] : JSON.parse(raw).elements.filter((e: { deleted?: boolean }) => !e.deleted);
};
const settle = (): Promise<void> => page.waitForTimeout(350);
const drawRect = async (x = 300, y = 250): Promise<void> => {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 40, { steps: 4 });
  await page.mouse.up();
};

it('abre um quadro existente sem regravar o arquivo', async () => {
  await open('a.draw4fun', fixture);
  expect(await page.locator('canvas').count()).toBe(1);
  await page.evaluate(() => (window as any).fake.views[0].save());
  expect(await writes()).toEqual([]);
});

it('cria um quadro novo, desenha com atalho e grava no arquivo', async () => {
  await page.evaluate(() => (window as any).fake.ribbon());
  await settle();
  await page.keyboard.press('r');
  await drawRect();
  await settle();
  expect(await alive('Quadro sem título.draw4fun')).toHaveLength(1);
});

it('desfaz com o atalho e grava', async () => {
  await open('a.draw4fun', '');
  await page.keyboard.press('r');
  await drawRect();
  await settle();
  await page.keyboard.press('ControlOrMeta+z');
  await settle();
  expect(await alive('a.draw4fun')).toHaveLength(0);
});

it('fechar a aba grava o texto ainda sendo digitado', async () => {
  await open('a.draw4fun', '');
  await page.keyboard.press('t');
  await page.mouse.click(300, 250);
  await page.waitForTimeout(100);
  await page.keyboard.type('rever');
  await page.evaluate(() => {
    const v = (window as any).fake.views[0];
    return v.onUnloadFile(v.file);
  });
  expect(await file('a.draw4fun')).toContain('rever');
  expect(await page.locator('canvas').count()).toBe(0);
});

it('arquivo ilegível mostra o aviso e fica intacto', async () => {
  await open('a.draw4fun', '{quebrado');
  expect(await page.locator('.draw4fun-error').count()).toBe(1);
  await page.evaluate(() => (window as any).fake.views[0].save(true));
  expect(await file('a.draw4fun')).toBe('{quebrado');
});

it('mudança de fora aparece sem regravar', async () => {
  await open('a.draw4fun', '');
  await page.evaluate((d) => (window as any).fake.external(0, d), fixture);
  await settle();
  expect(await writes()).toEqual([]);
  await page.keyboard.press('r');
  await drawRect();
  await settle();
  expect(await alive('a.draw4fun')).toHaveLength(5);
});

it('mudança de fora com desenho pendente junta os dois', async () => {
  await open('a.draw4fun', '');
  await page.keyboard.press('r');
  await drawRect();
  await page.evaluate((d) => (window as any).fake.external(0, d), fixture);
  await settle();
  expect(await alive('a.draw4fun')).toHaveLength(5);
});

it('com dois quadros abertos, só o ativo recebe teclas e colagem', async () => {
  await open('a.draw4fun', '');
  await open('b.draw4fun', '');
  await page.mouse.click(1200, 550); // ativa o segundo
  await settle();
  const before = [(await alive('a.draw4fun')).length, (await alive('b.draw4fun')).length];
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/plain', 'colado');
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, composed: true }));
  });
  await settle();
  expect((await alive('a.draw4fun')).length).toBe(before[0]);
  expect((await alive('b.draw4fun')).length).toBe((before[1] ?? 0) + 1);
});

it('digitar num campo do Obsidian não troca a ferramenta', async () => {
  await open('a.draw4fun', '');
  await page.locator('#busca').focus();
  await page.keyboard.type('r');
  expect(await page.locator('#busca').inputValue()).toBe('r');
  expect(await page.locator('button[title^="Retângulo"]').getAttribute('aria-pressed')).toBe('false');
});

it('o CSS não vaza para nenhum dos lados', async () => {
  await open('a.draw4fun', '');
  const css = (sel: string) => page.locator(sel).evaluate((n) => [getComputedStyle(n).backgroundColor, getComputedStyle(n).boxShadow]);
  expect((await css('#fora'))[0]).toBe('rgb(255, 0, 0)');
  expect(await css('button[title^="Retângulo"]')).toEqual(['rgba(0, 0, 0, 0)', 'none']);
});

it('os menus abrem embaixo do botão, mesmo na aba da direita', async () => {
  await open('a.draw4fun', '');
  await open('b.draw4fun', '');
  const button = page.locator('.diagram-button').nth(1);
  await button.click();
  const [b, m] = [await button.boundingBox(), await page.locator('.diagram-menu').boundingBox()];
  expect(Math.abs((b?.x ?? 0) - (m?.x ?? 0))).toBeLessThan(2);
});

it('insere um diagrama Mermaid como elementos', async () => {
  await open('a.draw4fun', '');
  await page.locator('.diagram-button').click();
  await page.getByText('Fluxograma').click();
  await page.locator('.preview img').waitFor({ timeout: 15000 });
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.getByRole('button', { name: 'Inserir', exact: true }).click();
  await expect.poll(async () => (await alive('a.draw4fun')).length, { timeout: 15000 }).toBeGreaterThan(8);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-2.png') });
});

const seedArrow = async (): Promise<void> => {
  await open('a.draw4fun', '');
  await page.keyboard.press('a');
  await page.mouse.move(700, 300);
  await page.mouse.down();
  await page.mouse.move(1000, 300, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.press('v');
};

it('clique duplo na linha escreve no meio dela', async () => {
  await seedArrow();
  await page.mouse.dblclick(760, 300);
  await page.waitForTimeout(100);
  await page.keyboard.type('sim');
  await page.keyboard.press('Enter');
  await settle();
  const [arrow, ...rest] = await alive('a.draw4fun');
  expect(rest).toEqual([]);
  expect(arrow).toMatchObject({ type: 'arrow', label: { text: 'sim' } });
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-label.png') });
});

it('seta desenhada entre dois quadrados fica presa e acompanha', async () => {
  await open('a.draw4fun', '');
  await page.keyboard.press('r');
  await drawRect(500, 250);
  await drawRect(900, 250);
  await page.keyboard.press('a');
  await page.mouse.move(530, 270);
  await page.mouse.down();
  await page.mouse.move(930, 270, { steps: 4 });
  await page.waitForTimeout(60);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-bind.png') });
  await page.mouse.up();
  await page.keyboard.press('v');
  await page.mouse.move(960, 270); // pega o segundo quadrado pela borda de fora, longe da seta
  await page.mouse.down();
  await page.mouse.move(960, 450, { steps: 4 });
  await page.mouse.up();
  await settle();
  const [a, b, arrow] = (await alive('a.draw4fun')) as { id: string; y: number; start: { id: string }; end: { id: string }; points: [number, number][] }[];
  expect([arrow?.start.id, arrow?.end.id]).toEqual([a?.id, b?.id]);
  expect(Math.abs((arrow?.points[1]?.[1] ?? 0) - (b?.y ?? 0))).toBeLessThan(45);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-bind2.png') });
});

it('monta um mapa mental só pelo teclado', async () => {
  await open('a.draw4fun', '');
  await page.getByLabel('Mapa mental').click();
  await page.waitForTimeout(100);
  const write = async (text: string, key: string) => {
    await page.keyboard.type(text);
    await page.keyboard.press(key);
    await page.waitForTimeout(80);
  };
  await write('Férias', 'Tab');
  await write('Praia', 'Tab');
  await write('Protetor', 'Enter');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(80);
  await write('Chinelo', 'Enter');
  await settle();
  const nodes = (await alive('a.draw4fun')) as { id: string; text: string; mind: { parent?: string } }[];
  const parentOf = (text: string) => nodes.find((n) => n.id === nodes.find((m) => m.text === text)?.mind.parent)?.text;
  expect(nodes.map((n) => n.text).sort()).toEqual(['Chinelo', 'Férias', 'Praia', 'Protetor']);
  expect([parentOf('Praia'), parentOf('Protetor'), parentOf('Chinelo')]).toEqual(['Férias', 'Praia', 'Praia']);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-mind.png') });
});

const triangle = JSON.stringify({
  type: 'excalidrawlib',
  version: 1,
  library: [[{ type: 'line', x: 0, y: 0, width: 138, height: 120, angle: 0, points: [[0, -80], [69, 40], [-69, 40], [0, -80]], strokeColor: '#000000', backgroundColor: '#fa5252', fillStyle: 'solid', strokeWidth: 1, roughness: 1 }]],
});

it('importa uma biblioteca, põe o desenho no quadro e a guarda no aparelho', async () => {
  await open('a.draw4fun', '');
  await page.getByLabel('Bibliotecas', { exact: true }).first().click();
  await page.locator('.library input[type=file]').setInputFiles({ name: 'Formas.excalidrawlib', mimeType: 'application/json', buffer: Buffer.from(triangle) });
  await page.getByLabel('Desenho 1').click();
  await settle();
  expect(await alive('a.draw4fun')).toMatchObject([{ type: 'arrow', head: false, style: { fillColor: '#fa5252' } }]);
  await page.getByLabel('Fechar bibliotecas').click();
  await page.getByLabel('Bibliotecas', { exact: true }).click();
  await page.getByLabel('Desenho 1').waitFor();
});

it('adiciona uma biblioteca do catálogo', async () => {
  const cors = { 'access-control-allow-origin': '*' };
  await page.route('https://libraries.excalidraw.com/**', (route) => {
    const url = route.request().url();
    if (url.endsWith('/libraries.json')) return route.fulfill({ headers: cors, json: [{ id: 'x', name: 'Shapes', source: 'eu/formas.excalidrawlib' }] });
    if (url.endsWith('/libraries/eu/formas.excalidrawlib')) return route.fulfill({ headers: cors, body: triangle });
    return route.abort();
  });
  await open('a.draw4fun', '');
  await page.getByLabel('Bibliotecas', { exact: true }).click();
  await page.getByRole('tab', { name: 'Catálogo' }).click();
  await page.getByLabel('Buscar no catálogo').fill('shapes');
  await page.getByRole('button', { name: 'Adicionar' }).click();
  await page.getByLabel('Desenho 1').waitFor();
});
