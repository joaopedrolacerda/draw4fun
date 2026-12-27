import { describe, expect, it } from 'vitest';
import { newBoardPath } from './newBoardPath';

describe('newBoardPath', () => {
  it('usa o nome padrão quando está livre', () => {
    expect(newBoardPath('Notas', () => false)).toBe('Notas/Quadro sem título.draw4fun');
  });

  it('na raiz do vault não põe barra', () => {
    expect(newBoardPath('/', () => false)).toBe('Quadro sem título.draw4fun');
    expect(newBoardPath('', () => false)).toBe('Quadro sem título.draw4fun');
  });

  it('numera quando já existe', () => {
    const taken = new Set(['Quadro sem título.draw4fun', 'Quadro sem título 1.draw4fun']);
    expect(newBoardPath('/', (p) => taken.has(p))).toBe('Quadro sem título 2.draw4fun');
  });
});
