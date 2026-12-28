// Login com Google. Quem guarda o acesso é o servidor do site (`web/server/auth.ts`), num cookie
// que a página não lê; daqui só se pede um token de acesso novo quando o atual vence, sem clique.
// O login leva a página inteira para o Google e volta. Não usa pop-up: a política de segurança
// da página do Google (Cross-Origin-Opener-Policy) faz o login por pop-up travar.

/** Folga antes do vencimento: um token a 1 minuto de vencer já é tratado como vencido. */
const EXPIRY_MARGIN_MS = 60_000;

export class NeedsAuthError extends Error {
  constructor(message = 'É preciso entrar com Google de novo.') {
    super(message);
    this.name = 'NeedsAuthError';
  }
}

/** Resultado da volta do Google: deu certo, deu erro, ou a página não veio do Google. */
export type RedirectResult = { ok: true } | { ok: false; error: string } | null;

const ERRORS: Record<string, string> = {
  estado: 'A resposta do Google não confere com o pedido. Tente entrar de novo.',
  negado: 'O acesso ao Google foi negado.',
  permissao: 'Para sincronizar, marque a permissão do Google Drive na tela do Google.',
  config: 'O login com Google ainda não foi configurado no servidor.',
};

export interface AuthEnv {
  currentUrl(): string;
  /** Troca a URL sem recarregar. */
  replaceUrl(url: string): void;
  navigate(url: string): void;
  fetch: typeof fetch;
  now(): number;
}

const browserEnv = (): AuthEnv => ({
  currentUrl: () => location.href,
  replaceUrl: (url) => history.replaceState(history.state, '', url),
  navigate: (url) => location.assign(url),
  fetch: (...args) => fetch(...args),
  now: Date.now,
});

export class ServerAuth {
  private env: AuthEnv;
  private current: { token: string; expiresAt: number } | null = null;
  private asking: Promise<string> | null = null;

  constructor(env: Partial<AuthEnv> = {}) {
    this.env = { ...browserEnv(), ...env };
  }

  /** Vai para o Google. A página sai daqui: a promessa não resolve. */
  connect(): Promise<void> {
    this.env.navigate('/api/auth/login');
    return new Promise(() => {});
  }

  /** Chame ao abrir a página: lê o resultado do login e limpa a URL. */
  completeRedirect(): RedirectResult {
    const url = new URL(this.env.currentUrl());
    const result = url.searchParams.get('drive');
    if (result === null) return null;
    url.searchParams.delete('drive');
    this.env.replaceUrl(url.toString());
    if (result === 'ok') return { ok: true };
    return { ok: false, error: ERRORS[result] ?? 'O Google recusou o login. Tente de novo.' };
  }

  /**
   * Token de acesso, renovado se preciso (`force`: o Drive recusou o atual). Lança
   * `NeedsAuthError` só quando o acesso acabou de verdade; outras falhas são passageiras.
   */
  token(force = false): Promise<string> {
    if (this.asking) return this.asking;
    if (!force && this.current && this.env.now() < this.current.expiresAt - EXPIRY_MARGIN_MS) {
      return Promise.resolve(this.current.token);
    }
    this.current = null;
    this.asking = this.renew().finally(() => {
      this.asking = null;
    });
    return this.asking;
  }

  /** Sai: o servidor revoga o acesso e apaga o cookie. */
  async disconnect(): Promise<void> {
    const res = await this.env.fetch('/api/auth/logout', { method: 'POST' });
    if (!res.ok) throw new Error('Não foi possível sair agora. Tente de novo.');
    this.current = null;
  }

  private async renew(): Promise<string> {
    const res = await this.env.fetch('/api/auth/token', { method: 'POST' });
    if (res.status === 401) throw new NeedsAuthError();
    if (res.status === 503) throw new Error(ERRORS.config);
    if (!res.ok) throw new Error('O Google não respondeu. Vamos tentar de novo sozinhos.');
    const body = (await res.json()) as { accessToken: string; expiresIn: number };
    this.current = { token: body.accessToken, expiresAt: this.env.now() + body.expiresIn * 1000 };
    return body.accessToken;
  }
}
