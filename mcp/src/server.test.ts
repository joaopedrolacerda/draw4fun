import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { beforeAll, beforeEach, expect, it } from 'vitest';
import { FakeDrive } from '../../web/src/test/fakeDrive';
import { boardFromJson } from '../../web/src/lib/core';
import { measure, ready } from './assets';
import { layered } from './layout';
import { createServer } from './server';

interface El { id: string; tipo: string; x: number; y: number; largura: number; altura: number; texto?: string; cor?: string; liga?: string[]; preenchimento?: string }

let drive: FakeDrive;
let client: Client;
beforeAll(() => ready());
beforeEach(async () => {
  drive = new FakeDrive();
  client = new Client({ name: 'teste', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([createServer(drive).connect(a), client.connect(b)]);
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0]?.text ?? '';
  if (res.isError) throw new Error(text);
  return JSON.parse(text);
}
const read = async (quadro: string): Promise<El[]> => (await call('ler_quadro', { quadro })).elementos;
const flow = {
  caixas: [{ ref: 'a', texto: 'Pedido' }, { ref: 'b', texto: 'Pagamento aprovado?' }, { ref: 'c', texto: 'Enviar' }],
  setas: [{ de: 'a', para: 'b' }, { de: 'b', para: 'c', texto: 'sim' }, { de: 'b', para: 'a', texto: 'não' }],
};

it('cria um fluxo num espaço novo, com setas presas e sem sobrepor caixas', async () => {
  const made = await call('criar_quadro', { nome: 'Vendas', espaco: 'Trabalho', ...flow });
  expect(await call('listar_quadros')).toMatchObject({ espacos: ['Trabalho'], quadros: [{ nome: 'Vendas', espaco: 'Trabalho' }] });
  const els = await read('vendas');
  const boxes = els.filter((e) => e.tipo === 'caixa');
  expect(boxes.map((b) => b.texto)).toEqual(['Pedido', 'Pagamento aprovado?', 'Enviar']);
  expect(boxes.every((b, i) => i === 0 || b.y >= (boxes[i - 1]?.y ?? 0) + (boxes[i - 1]?.altura ?? 0))).toBe(true);
  const arrows = els.filter((e) => e.tipo === 'seta');
  expect(arrows.map((a) => a.liga)).toEqual([[made.ids.a, made.ids.b], [made.ids.b, made.ids.c], [made.ids.b, made.ids.a]]);
  expect(arrows.map((a) => a.texto)).toEqual([undefined, 'sim', 'não']);
});

it('ida e volta entre duas caixas não ficam uma em cima da outra', async () => {
  await call('criar_quadro', { nome: 'Q', ...flow });
  const [go, , back] = (await read('Q')).filter((e) => e.tipo === 'seta');
  expect(Math.abs((go?.x ?? 0) - (back?.x ?? 0))).toBeGreaterThan(50);
});

it('desenha abaixo do que já existe e liga a uma caixa antiga', async () => {
  const made = await call('criar_quadro', { nome: 'Q', ...flow });
  const bottom = Math.max(...(await read('Q')).map((e) => e.y + e.altura));
  const more = await call('desenhar', { quadro: 'Q', caixas: [{ ref: 'd', texto: 'Fim' }], setas: [{ de: made.ids.c, para: 'd' }] });
  const els = await read('Q');
  expect(els.find((e) => e.id === more.ids.d)?.y).toBeGreaterThan(bottom);
  expect(els.at(-1)?.liga).toEqual([made.ids.c, more.ids.d]);
});

it('edita: texto, cor e posição da caixa levam o texto e as setas junto', async () => {
  const { ids } = await call('criar_quadro', { nome: 'Q', ...flow });
  await call('editar_elementos', {
    quadro: 'Q',
    mudancas: [{ id: ids.a, texto: 'Pedido recebido pelo site da loja', x: 900, y: 50, cor: '#1d4ed8', preenchimento: '#dbeafe' }],
    apagar: [ids.c],
  });
  const els = await read('Q');
  expect(els.find((e) => e.id === ids.a)).toMatchObject({ x: 900, y: 50, cor: '#1d4ed8', preenchimento: '#dbeafe', texto: 'Pedido recebido pelo\nsite da loja' });
  expect(els.filter((e) => e.tipo === 'texto')).toEqual([]);
  expect(els.find((e) => e.id === ids.c)).toBeUndefined();
  const arrow = els.find((e) => e.tipo === 'seta' && e.liga?.[0] === ids.a);
  expect((arrow?.x ?? 0) + (arrow?.largura ?? 0)).toBeGreaterThan(850);
});

it('mudança feita no site durante a edição não se perde', async () => {
  await call('criar_quadro', { nome: 'Q' });
  const file = drive.boards()[0];
  const download = drive.download.bind(drive);
  drive.download = async (id) => {
    drive.download = download;
    const old = await download(id);
    const site = boardFromJson(old);
    site.addRectangle(0, 0, 50, 50, '#000000', 2, 1);
    drive.write(id, site.toJson());
    site.free();
    return old;
  };
  await call('desenhar', { quadro: 'Q', caixas: [{ ref: 'a', texto: 'Do Claude' }] });
  expect(file && (await read('Q')).filter((e) => e.tipo === 'caixa')).toHaveLength(2);
});

it('erros claros, sem gravar nada', async () => {
  await call('criar_quadro', { nome: 'Q' });
  await call('criar_quadro', { nome: 'Q' });
  const before = drive.boards().map((b) => b.hash);
  await expect(call('ler_quadro', { quadro: 'outro' })).rejects.toThrow(/Não achei/);
  await expect(call('ler_quadro', { quadro: 'Q' })).rejects.toThrow(/Há 2 quadros/);
  const id = drive.boards()[0]?.id;
  await expect(call('desenhar', { quadro: id, caixas: [{ ref: 'a' }], setas: [{ de: 'a', para: 'x' }] })).rejects.toThrow(/"x"/);
  await expect(call('editar_elementos', { quadro: id, apagar: ['nada'] })).rejects.toThrow(/Não há elemento/);
  await expect(call('criar_quadro', { nome: 'R', setas: [{ de: 'a', para: 'b' }] })).rejects.toThrow();
  expect(drive.boards().map((b) => b.hash)).toEqual(before);
});

it('quadro ilegível não é alterado', async () => {
  drive.put({ name: 'Futuro', content: '{"schemaVersion":99,"elements":[]}' });
  await expect(call('desenhar', { quadro: 'Futuro', caixas: [{ ref: 'a' }] })).rejects.toThrow(/não pôde ser lido/);
  expect(drive.boards()[0]?.content).toBe('{"schemaVersion":99,"elements":[]}');
});

it('mede com a fonte do quadro e arruma ciclos em camadas', () => {
  expect(measure('iii', 20).width).toBeLessThan(measure('MMM', 20).width);
  const n = (key: string) => ({ key, width: 100, height: 50 });
  const at = layered([n('a'), n('b'), n('c')], [['a', 'b'], ['b', 'c'], ['c', 'a']], 'direita');
  expect([...at.values()].map(([x]) => x)).toEqual([0, 190, 380]);
});
