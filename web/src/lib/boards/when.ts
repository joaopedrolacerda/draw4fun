/** "agora", "há 5 min", "ontem", "12 de mar.": quando o quadro mudou, em poucas letras. */
export function when(then: number, now = Date.now()): string {
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return 'agora';
  if (minutes < 60) return `há ${minutes} min`;
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(then)) / 86_400_000);
  if (days === 0) return `há ${Math.floor(minutes / 60)} h`;
  if (days === 1) return 'ontem';
  if (days < 7) return `há ${days} dias`;
  return new Date(then).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' });
}
