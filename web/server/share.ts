// Link só para ver um quadro. O arquivo continua privado no Drive de quem compartilha: o link leva,
// cifrado, o acesso dessa pessoa e o arquivo, e só este servidor consegue abri-lo. Não há banco:
// quem liga e desliga o link é uma marca no próprio arquivo (`SHARE_KEY`), que tem de bater com a do link.

import type { Renewal } from './auth.ts';

const DRIVE = 'https://www.googleapis.com/drive/v3/files';
/** Marca do arquivo com a chave do link. A mesma de `src/lib/drive/api.ts`. */
const SHARE_KEY = 'draw4funLink';

export interface ShareDeps {
  seal(text: string): string;
  open(sealed: string): string | null;
  renew(refresh: string): Promise<Renewal>;
  fetch: typeof fetch;
}

export type SharedBoard = { name: string; json: string } | 'gone' | 'failed';

interface Doc {
  elements?: { deleted?: boolean; fileId?: string }[];
  files?: Record<string, unknown>;
}

/** O arquivo guarda o que foi apagado, para o merge; quem recebe o link não deve ver isso. */
export function withoutDeleted(json: string): string {
  const doc = JSON.parse(json) as Doc;
  const elements = (doc.elements ?? []).filter((e) => !e.deleted);
  const used = new Set(elements.map((e) => e.fileId));
  const files = Object.fromEntries(Object.entries(doc.files ?? {}).filter(([id]) => used.has(id)));
  return JSON.stringify({ ...doc, elements, ...(doc.files ? { files } : {}) });
}

export function createShare({ seal, open, renew, fetch: doFetch }: ShareDeps) {
  return {
    /** Texto do link, ou `null` se o pedido não faz sentido. */
    link(refresh: string, file: string, key: string): string | null {
      const valid = /^[\w-]{5,200}$/.test(file) && /^[\w-]{16,64}$/.test(key);
      return valid ? seal(JSON.stringify([refresh, file, key])) : null;
    },

    async read(link: string): Promise<SharedBoard> {
      const opened = open(link);
      if (!opened) return 'gone';
      const [refresh = '', file = '', key = ''] = JSON.parse(opened) as string[];
      const access = await renew(refresh);
      if (typeof access === 'string') return access === 'ended' ? 'gone' : 'failed';
      const get = (query: string) =>
        doFetch(`${DRIVE}/${encodeURIComponent(file)}?${query}`, {
          headers: { Authorization: `Bearer ${access.token}` },
          signal: AbortSignal.timeout(20_000),
        });

      const info = await get('fields=name,trashed,appProperties');
      if (info.status === 404) return 'gone';
      if (!info.ok) return 'failed';
      const meta = (await info.json()) as { name?: string; trashed?: boolean; appProperties?: Record<string, string> };
      if (meta.trashed || !key || meta.appProperties?.[SHARE_KEY] !== key) return 'gone';

      const content = await get('alt=media');
      if (!content.ok) return 'failed';
      return { name: (meta.name ?? '').replace(/\.draw4fun$/, ''), json: withoutDeleted(await content.text()) };
    },
  };
}
