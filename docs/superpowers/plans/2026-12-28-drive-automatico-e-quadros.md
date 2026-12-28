# Drive sempre ligado e vários quadros: plano

**Spec:** `docs/superpowers/specs/2026-12-28-drive-automatico-e-quadros-design.md`

**Arquitetura:** o IndexedDB é a única verdade do aparelho (um registro por quadro, com `rev` e
`sentRev`). Abas e Drive só conversam com ele, sempre pelo merge do núcleo. Um servidor Node sem
dependências guarda o refresh token num cookie cifrado e devolve tokens de acesso.

## Tarefas
- [x] 1. `web/server/auth.ts` (`createAuthHandler(cfg)`), `server/main.ts`, plugin no Vite, Caddy e Docker.
      Rotas: `GET /api/auth/login`, `GET /api/auth/callback`, `POST /api/auth/token`, `POST /api/auth/logout`.
- [x] 2. `lib/drive/auth.ts`: `ServerAuth` (`token(force?)`, `connect()`, `disconnect()`, `completeRedirect()`).
- [x] 3. `lib/boards/content.ts` e `lib/boards/store.ts`: `BoardStore`, migração do desenho único para
      o quadro `principal` no espaço `pessoal`, lixeira de 30 dias, aviso entre abas.
- [x] 4. `lib/drive/api.ts`, `sync.ts`, `controller.ts`: pastas por espaço, todos os quadros, nova
      tentativa em 401, trava entre abas.
- [x] 5. `BoardsPanel.svelte`, troca de quadro no `App.svelte`, aviso de pendência no Drive.
- [x] 6. Teste no navegador, documentação.

## Foco da revisão (cada item com teste)
1. Duas abas desenhando no mesmo quadro: as duas mudanças ficam.
2. Aparelho novo com quadro vazio e Drive já cheio: nada é apagado nem renomeado.
3. Arquivo de quadro na lixeira do Drive com mudança local não enviada: o quadro volta.
4. Um quadro ilegível no Drive não impede os outros de sincronizar e não é sobrescrito.
5. Google fora do ar ao renovar: conta como falha passageira, não como "entre de novo".
