// Quando o quadro roda dentro de outro programa (o plugin do Obsidian, em `obsidian/`), é ele
// que guarda o arquivo e decide quais teclas são do quadro. No site não há hospedeiro.

export interface BoardHost {
  /** Conteúdo do arquivo; vazio é um quadro novo. Lido quando o núcleo termina de carregar. */
  load(): string;
  /** O desenho mudou: hora de agendar a gravação. */
  onChange(): void;
  /** O conteúdo não pôde ser lido. O quadro não abre, e o arquivo não deve ser sobrescrito. */
  onUnreadable(error: unknown): void;
  /** O evento é deste quadro? Pode haver vários abertos, além de outros campos de texto. */
  accepts(event: Event): boolean;
}
