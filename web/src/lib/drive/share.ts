// Link só para ver um quadro, do lado de quem compartilha e de quem abre. Veja `server/share.ts`.
import type { DriveApi } from './api';
import { NeedsAuthError } from './auth';

const PREFIX = '#ver=';

/** O link que a página recebeu, se ela foi aberta por um. Vem depois do `#`, que não vai ao servidor. */
export function sharedLink(hash: string): string | null {
  return hash.startsWith(PREFIX) ? hash.slice(PREFIX.length) : null;
}

export class Sharing {
  constructor(
    private drive: Pick<DriveApi, 'shareKey' | 'setShareKey'>,
    private env = { fetch: ((...args) => fetch(...args)) as typeof fetch, site: () => location.origin },
  ) {}

  /** Endereço do link, ou `null` se o quadro não está compartilhado. */
  async current(fileId: string): Promise<string | null> {
    const key = await this.drive.shareKey(fileId);
    return key ? this.address(fileId, key) : null;
  }

  async start(fileId: string): Promise<string> {
    const key = crypto.randomUUID();
    // O endereço primeiro: se falhar, o quadro não fica compartilhado sem ninguém ver.
    const address = await this.address(fileId, key);
    await this.drive.setShareKey(fileId, key);
    return address;
  }

  stop(fileId: string): Promise<void> {
    return this.drive.setShareKey(fileId, null);
  }

  private async address(file: string, key: string): Promise<string> {
    const res = await this.env.fetch(`/api/auth/share?${new URLSearchParams({ file, key })}`, { method: 'POST' });
    if (res.status === 401) throw new NeedsAuthError();
    if (!res.ok) throw new Error('Não foi possível criar o link agora. Tente de novo.');
    return `${this.env.site()}/${PREFIX}${((await res.json()) as { link: string }).link}`;
  }
}

/** O link foi desligado, ou o quadro foi apagado. */
export class LinkGoneError extends Error {}

export async function openShared(link: string, fetchFn: typeof fetch = (...args) => fetch(...args)): Promise<{ name: string; json: string }> {
  const res = await fetchFn('/api/auth/shared', { method: 'POST', headers: { 'X-Draw4fun-Link': link } });
  if (res.status === 404) throw new LinkGoneError('Este link não está mais ativo.');
  if (!res.ok) throw new Error('Não foi possível abrir o quadro agora.');
  return (await res.json()) as { name: string; json: string };
}
