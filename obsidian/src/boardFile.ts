// O conteúdo do arquivo aberto e a decisão do que gravar. Sem Obsidian nem DOM, para testar.

/** O que fazer com o quadro na tela quando o arquivo muda por fora (sincronização, git...). */
export type ExternalChange = 'ignore' | 'replace' | 'merge';

export class BoardFile {
  /** Último conteúdo lido do arquivo ou entregue para gravar. */
  private raw = '';
  private dirty = false;
  private locked = false;

  /** Outro arquivo foi aberto. */
  load(raw: string): void {
    this.raw = raw;
    this.dirty = false;
    this.locked = false;
  }

  markChanged(): void {
    if (!this.locked) this.dirty = true;
  }

  /** O conteúdo não pôde ser lido: a partir daqui nada o sobrescreve. */
  markUnreadable(): void {
    this.locked = true;
    this.dirty = false;
  }

  /**
   * O que deve estar no arquivo agora. Só serializa se algo mudou: abrir um quadro sem
   * mexer não regrava. `serialize` devolve `null` enquanto o quadro não está montado.
   */
  contents(serialize: () => string | null): string {
    if (!this.dirty) return this.raw;
    const json = serialize();
    if (json === null) return this.raw;
    this.raw = json;
    this.dirty = false;
    return json;
  }

  /** O arquivo mudou no disco. A nossa própria gravação também chega aqui: essa é ignorada. */
  receive(raw: string): ExternalChange {
    if (raw === this.raw) return 'ignore';
    this.raw = raw;
    this.locked = false;
    return this.dirty ? 'merge' : 'replace';
  }
}
