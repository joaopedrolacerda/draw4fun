import { describe, expect, it } from 'vitest';
import { LINE_HEIGHT, fontString, measureText, wrapLines } from './text';

// Medida falsa: cada caractere vale meia letra do tamanho da fonte.
const fake = (size: number) => (line: string) => line.length * size * 0.5;

describe('measureText', () => {
  it('largura é a da linha mais comprida; altura soma as linhas', () => {
    expect(measureText('oi\nmundo', 20, fake(20))).toEqual({ width: 50, height: 2 * 20 * LINE_HEIGHT });
  });

  it('linha vazia conta na altura e não na largura', () => {
    expect(measureText('', 10, fake(10))).toEqual({ width: 0, height: 10 * LINE_HEIGHT });
    expect(measureText('a\n\n', 10, fake(10)).height).toBe(3 * 10 * LINE_HEIGHT);
  });

  it('com largura fixa, a altura conta as quebras', () => {
    expect(measureText('oi mundo', 20, fake(20), 60)).toEqual({ width: 60, height: 2 * 20 * LINE_HEIGHT });
  });

  it('quebra nos espaços e no hífen, corta palavra grande e mantém o que foi digitado', () => {
    const wrap = (text: string, chars: number) => wrapLines(text, chars * 10, fake(20));
    expect(wrap('um dois três', 7)).toEqual(['um dois', 'três']);
    expect(wrap('a\n\nb c', 9)).toEqual(['a', '', 'b c']);
    expect(wrap('um guarda-chuva', 10)).toEqual(['um guarda-', 'chuva']);
    expect(wrap('x -5', 3)).toEqual(['x', '-5']);
    expect(wrap('abcdefgh ij', 3)).toEqual(['abc', 'def', 'gh', 'ij']);
    expect(wrap('abc', 0)).toEqual(['a', 'b', 'c']);
    expect(wrap('', 5)).toEqual(['']);
  });

  it('fonte inclui o tamanho e a família manuscrita', () => {
    expect(fontString(24)).toMatch(/^24px Kalam/);
  });
});
