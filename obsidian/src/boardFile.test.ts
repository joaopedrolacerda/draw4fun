import { describe, expect, it } from 'vitest';
import { BoardFile } from './boardFile';

const never = (): string => {
  throw new Error('não era para serializar');
};

describe('BoardFile', () => {
  it('abrir sem mexer devolve o arquivo igual, sem regravar', () => {
    const f = new BoardFile();
    f.load('{"a":1}');
    expect(f.contents(never)).toBe('{"a":1}');
  });

  it('depois de uma mudança devolve o quadro atual', () => {
    const f = new BoardFile();
    f.load('velho');
    f.markChanged();
    expect(f.contents(() => 'novo')).toBe('novo');
    expect(f.contents(never)).toBe('novo');
  });

  it('sem quadro montado, a mudança continua pendente', () => {
    const f = new BoardFile();
    f.load('velho');
    f.markChanged();
    expect(f.contents(() => null)).toBe('velho');
    expect(f.contents(() => 'novo')).toBe('novo');
  });

  it('arquivo ilegível nunca é sobrescrito', () => {
    const f = new BoardFile();
    f.load('quebrado');
    f.markUnreadable();
    f.markChanged();
    expect(f.contents(never)).toBe('quebrado');
  });

  it('abrir outro arquivo tira a trava e a mudança pendente do anterior', () => {
    const f = new BoardFile();
    f.load('quebrado');
    f.markUnreadable();
    f.load('bom');
    expect(f.contents(never)).toBe('bom');
    f.markChanged();
    expect(f.contents(() => 'novo')).toBe('novo');
  });

  it('ignora o aviso da própria gravação', () => {
    const f = new BoardFile();
    f.load('velho');
    f.markChanged();
    f.contents(() => 'novo');
    f.markChanged(); // desenhou mais enquanto gravava
    expect(f.receive('novo')).toBe('ignore');
    expect(f.contents(() => 'mais novo')).toBe('mais novo');
  });

  it('mudança de fora sem nada pendente troca o quadro', () => {
    const f = new BoardFile();
    f.load('velho');
    expect(f.receive('de fora')).toBe('replace');
    expect(f.contents(never)).toBe('de fora');
  });

  it('mudança de fora com algo pendente junta os dois', () => {
    const f = new BoardFile();
    f.load('velho');
    f.markChanged();
    expect(f.receive('de fora')).toBe('merge');
    expect(f.contents(() => 'os dois')).toBe('os dois');
  });
});
