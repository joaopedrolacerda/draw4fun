# draw4fun

Quadro branco com traço de esboço: formas que parecem feitas à mão, traço livre e canvas infinito.
O app é original: a ideia é a mesma de outros quadros de esboço, mas sem copiar nome, marca nem visual de nenhum.
Interface e textos em português do Brasil.

## Partes
| Pasta | O que é |
|---|---|
| `core/` | Crate Rust `draw4fun-core`: modelo do documento, geometria, traço de esboço, JSON e merge. Sem dependência de plataforma. |
| `core-wasm/` | Ponte wasm-bindgen para a web. Só traduz tipos; regra nenhuma aqui. |
| `web/` | Site: Vite + Svelte 5 + TypeScript. O canvas usa Canvas 2D. Em `web/server/`, o login com Google (Node, sem dependências). |
| `obsidian/` | Plugin do Obsidian (só desktop): monta o `App.svelte` da web numa aba e salva em arquivos `.draw4fun` do vault. |
| `mcp/` | Servidor MCP local (Node): o Claude lê, cria e edita quadros no Drive. Usa o núcleo, o `DriveApi` e o merge da web. |
| `fixtures/` | JSON de exemplo lido pelos testes do Rust e do TS. |

Ordem do projeto: web primeiro, com login Google e sincronização no Drive; depois o app Swift
(iOS, iPadOS, macOS), que vai usar o mesmo `core` pelo UniFFI (`core-ffi/`, ainda não existe).

## Regras
- **Toda mudança vem com testes, e todos precisam passar.**
- Regra de desenho, geometria, formato do arquivo e merge ficam no `core`. A web e o app não reimplementam.
- O formato do arquivo tem `schemaVersion`. Mudou de um jeito que versões antigas não leem: suba a versão e escreva a migração em `Document::from_json`.
- Texto: a plataforma mede (largura e altura) e grava no elemento; o núcleo usa a medida para clique e limites. Canto muda o tamanho da letra; lateral fixa a largura (`wrap: true`) e o texto quebra. `text` guarda só o digitado: as quebras saem de `wrapLines` ao medir e ao desenhar, então quem mede um texto que já existe passa `board.wrapWidth(id)`.
- Imagens ficam dentro do arquivo, em `files`, como data URL, com chave pelo SHA-256 do conteúdo (a mesma imagem colada duas vezes ocupa espaço uma vez). Imagens com mais de 2048 px ou 1,5 MB são reduzidas antes de entrar.
- Copiar e colar: a área de transferência recebe um JSON marcado com `"type": "draw4fun/clipboard"`, com os elementos e as imagens que eles usam, então funciona entre abas e entre desenhos. A cópia ganha id novo e mantém a semente (o rabisco sai igual). Ctrl/Cmd+C e X são tratados na tecla (`document.execCommand('copy')`, com a API de área de transferência como plano B), porque o Safari nem sempre dispara `copy` sem texto selecionado.
- Seleção múltipla: Shift+clique soma ou tira, arrastar no vazio faz a seleção por caixa (entra o que fica inteiro dentro; com Shift, soma), Ctrl/Cmd+A seleciona tudo. Mover, redimensionar (o grupo estica por igual), apagar, duplicar, copiar e copiar como PNG valem para todos. `editor.selectedIds` tem todos; `editor.selectedId` só existe com exatamente um (editar texto).
- Cor de fundo (botão quadradinho na barra: branco, preto, amarelo; lista em `lib/background.ts`): fica no arquivo, em `background {color, version, nonce}`, e o merge decide como nos elementos (versão maior, depois nonce). Não entra no desfazer. A tinta guardada não muda: só na hora de desenhar (`displayInk`), tinta quase preta vira clara no fundo escuro e tinta quase branca vira escura no claro. Imagens (e diagramas inseridos como imagem) não são adaptados; diagramas como elementos usam a tinta e se adaptam.
- Copiar como PNG (botão na seleção ou Shift+Alt+C): o `Renderer.renderToPng` desenha só os selecionados num canvas à parte (com a cor de fundo do quadro, escala 2, margem 16, no máximo 8192 px de lado; contas em `lib/exportImage.ts`) e a imagem vai para a área de transferência como promessa dentro do `ClipboardItem`, ainda no clique, porque o Safari só aceita assim.
- Desfazer/refazer fica no núcleo (`core/src/history.rs`). Toda operação que muda um elemento chama `record` antes de mudar; o editor chama `endStep` ao fim de cada gesto, então um gesto inteiro vira um passo. Desfazer grava o conteúdo antigo como mudança nova (versão maior), para o merge não confundir com uma cópia velha. Operação nova no `Board` que muda elemento precisa chamar `record`/`record_new`.
- Quadros e espaços (`web/src/lib/boards/store.ts`): o IndexedDB é a única verdade do aparelho. Abas e Drive nunca trocam conteúdo direto; toda gravação passa por `save`/`applyRemote`, que junta com o que está guardado pelo merge do núcleo na mesma transação. `rev` diferente de `sentRev` é conteúdo a enviar; `metaDirty` é nome, espaço ou lixeira a enviar. Não grave conteúdo por fora disso: é o que impede uma aba de apagar a outra.
- Ids fixos: espaço `pessoal` e quadro `principal` (o quadro único de antes). Assim aparelhos diferentes concordam sem combinar. Conteúdo ilegível, local ou do Drive, nunca é sobrescrito.
- Mudança vinda de outra aba ou do Drive entra por `mergeStored` no `App.svelte`, que não marca o quadro como mudado: senão as abas ficariam regravando uma à outra. Compare conteúdos com `sameContent`, nunca pelo texto (a ordem dos elementos varia).
- Drive: escopo `drive.file`. Cada espaço é uma pasta dentro de "draw4fun" e cada quadro um arquivo, achados pelas marcas `draw4fun` e `draw4funId`, não pelo nome. A lixeira é a do Drive (30 dias).
- Login: o servidor (`web/server/`) troca o código do Google e guarda o refresh token num cookie `HttpOnly` cifrado; a página só pede tokens de acesso em `/api/auth/token`. Só 401 quer dizer "entre de novo"; o resto é passageiro. O ID do cliente vem de `VITE_GOOGLE_CLIENT_ID` e o segredo de `GOOGLE_CLIENT_SECRET` (sem `VITE_`, para nunca ir ao site). Não use pop-up: a política de segurança da página do Google trava o login.
- Link só para ver (`web/server/share.ts`, `lib/drive/share.ts`, `Viewer.svelte`): o link é `/#ver=` + refresh token, arquivo e chave, cifrados com uma chave própria (não a do cookie). Vale enquanto a marca `draw4funLink` do arquivo no Drive for igual à chave dele. O servidor tira os elementos apagados e as imagens sem uso antes de entregar. O `Viewer` não lê nem grava nada no navegador. O link vai no cabeçalho `X-Draw4fun-Link`, nunca no endereço nem em logs.
- MCP remoto (`web/server/oauth.ts` e `mcp/src/http.ts`): `/mcp` no servidor do site, com OAuth 2.1 (PKCE, registro automático) sem banco: cadastro, código e acesso são textos cifrados, cada tipo com a sua chave. O Google volta por `/api/auth/callback`, o mesmo do site; o cookie `d4f_mcp` diz que o login é de um programa. A tela de permissão própria não pode sair: sem ela, um site qualquer pegaria carona no acesso já dado ao Google. O Dockerfile gera `draw4fun-mcp-http.js` (`vite build --mode http`).
- MCP (`mcp/src/`): `server` (ferramentas), `boards` (Drive), `drawing` (caixas, setas e textos pelo núcleo), `layout` (posição automática), `login`. Texto de caixa é um `text` com o centro dentro do retângulo: mudou a caixa, leve o texto junto. Toda gravação confere o Drive e junta antes de enviar. Nada na saída padrão além do protocolo.
- Seta é uma lista de pontos (`points: [[x, y], ...]`, ponta no último): a ferramenta faz setas retas de dois pontos; mais pontos fazem dobras. Boneco (`figure`) é uma caixa onde o núcleo desenha cabeça, tronco, braços e pernas.
- Diagramas usam a biblioteca oficial do Mermaid (`web/src/lib/mermaid.ts`), baixada só quando a janela de diagrama abre, com rótulos em SVG puro (`htmlLabels: false`) e fonte Kalam. A configuração do Mermaid é global, então os desenhos passam por uma fila (`renderSvg`), cada um com o seu visual. Os modelos (fluxograma, sequência, classes, estados, entidade-relacionamento) ficam em `TEMPLATES`.
  - Padrão, elementos editáveis (`renderMermaidShapes`): SVG em visual `classic`, posto fora da tela e transparente (com `visibility: hidden` tudo pareceria escondido), lido por `extractShapes` em `lib/diagramShapes.ts`. Retângulo com borda vira `rectangle`; caminhos, polígonos, círculos e linhas viram `arrow` (com `head` quando o `marker-end` é de seta, senão `head: false`, que é só a linha); `text` vira texto, uma linha por `tspan` filho. Fora: `defs`/`marker`, retângulos só com preenchimento (fundo de rótulo) e formas só com preenchimento maiores que 30 px. `dedupe` tira traços repetidos (o Mermaid desenha contornos em dobro ou em pedaços). `Editor.insertDiagram` encaixa tudo no centro da tela, com a tinta atual, num passo só do desfazer e já selecionado.
  - Opção imagem (`renderMermaid`): visual `handDrawn`, fonte embutida em `@font-face`, entra como `image/svg+xml`.
  - Texto simples (`web/src/lib/plainDiagram.ts`, sem IA, só regras fixas): `plainToMermaid` traduz passos em português para Mermaid antes de desenhar. Um passo por linha, ligado ao de cima; termina em `?` (ou `se ...` com respostas) é decisão, com respostas recuadas embaixo (`sim: Assar`) que se juntam no próximo passo sem recuo; só `sim` (ou só `não`) deixa o outro caminho seguir direto; mesmo texto é o mesmo passo; `volta para X` liga e encerra o caminho; `fim` encerra; `A -> B` liga em fila; `direção: horizontal`. Se toda linha é `Quem -> Para quem: mensagem`, vira sequência (`-->` é resposta). A janela alterna entre "Texto simples" e "Mermaid" (passar para Mermaid leva o código traduzido; voltar recupera o texto). No texto simples, Tab recua e Enter mantém o recuo (e recua depois de uma pergunta).
- `Arrow` tem `head` (padrão `true`, só gravado quando é `false`): sem ponta é uma linha por vários pontos. No WASM, `addPolyline([x0, y0, ...], head, ...)`.
- O app se chamava Rabisco. Dados com os nomes antigos continuam valendo e são migrados sozinhos: chaves `rabisco:*` do navegador e o banco `rabisco` do IndexedDB (ao abrir a página), a pasta "Rabisco" e o arquivo "Meu quadro.rabisco" com a marca `rabisco=board` no Drive (renomeados na primeira sincronização, mesmo id e conteúdo), e cópias `"rabisco/clipboard"` na área de transferência. Não tire esse suporte sem um motivo: há quadros salvos com os nomes antigos.
- Texto na linha: clique duplo (ferramenta de seleção) ou Enter numa linha/seta. Fica em `label` na própria `Arrow` (texto e medida); a posição é a metade do comprimento (`geometry::midpoint`), calculada, nunca guardada. O renderer corta a linha na área do texto (`labelBounds`).
- Seta presa a formas (`core/src/bind.rs`): `start`/`end` na `Arrow` guardam `{id, x, y}`, a forma e o ponto dela (fração da caixa) para onde a seta aponta. `follow` recalcula as pontas depois de mover, redimensionar ou mudar uma caixa: operação nova no `Board` que mude a posição de uma forma precisa chamá-lo. Gruda em retângulo, boneco, imagem e linha fechada; Ctrl/Cmd ao desenhar deixa solta. Arrastar só a seta solta o vínculo.
- Preenchimento: `style.fillColor`, só em forma com miolo (`geometry::fill_polygon`: retângulo e linha sem ponta com 3 pontos ou mais). Preenchida, a forma responde ao clique no miolo.
- Estilo (`core/src/style.rs`): `StyleChange` diz a quais formas cada ajuste se aplica (`fits`) e `Board::restyle` muda; `Board::reorder` muda a camada (`Element.z`, ordem de `visible()`). `dash`, `rounded`, `opacity` e `z` são opcionais e ficam fora do JSON no valor padrão. No site, `Editor.selectionStyle` alimenta o `StylePanel` e `Editor.restyle(mudança, done)` aplica; com `done = false` (arrastando a opacidade) o passo do desfazer continua aberto.
- Mapa mental (`core/src/mind.rs`): ideia é um `text` com `mind {parent, order, dx, dy}`. A linha entre ideias não é elemento: `mindPath` calcula na hora (não guarde em cache pela versão, depende da mãe). `arrange` rearruma o mapa depois de criar, escrever, redimensionar ou apagar, nunca no merge (geraria mudança nova a cada sincronização). Mover, copiar e apagar levam os ramos; para mover vários use `translateMany`, que não anda em dobro. Tab cria ramo, Enter irmão, F2 ou clique duplo edita.
- Bibliotecas do Excalidraw (`web/src/lib/library.ts`, painel em `LibraryPanel.svelte`): `.excalidrawlib` vira `DiagramShape` com `style` próprio e entra por `insertDiagram` com `keepOrder`. Ficam no IndexedDB do aparelho (`draw4fun-bibliotecas`), com o arquivo original, não no quadro. O catálogo (libraries.excalidraw.com) só é acessado quando a aba dele abre. Perdem-se: tracejado, hachura (vira cor clara), giro de texto e imagens.
- `label`, `start`, `end`, `fillColor` e `mind` são campos opcionais: `schemaVersion` continua 1, e uma versão antiga abre o arquivo sem eles.
- Plugin do Obsidian: o `App.svelte` recebe um `host` (`web/src/lib/host.ts`), que troca IndexedDB, Drive e status pelo arquivo do vault; sem `host`, é o site. O quadro fica num Shadow DOM (cores e base em `web/src/theme.css`, que serve aos dois), então nada de CSS global novo fora do `theme.css`, e alvo de evento se lê com `targetOf`, não `e.target`. As teclas chegam pelo `Scope` da aba (`handleKey`): se o quadro usa a tecla, chama `preventDefault`. O que gravar é decidido em `obsidian/src/boardFile.ts`: abrir sem mexer não regrava, arquivo ilegível nunca é sobrescrito, mudança de fora troca o quadro ou, com algo pendente, passa pelo merge do núcleo. WASM, fonte e Mermaid vão embutidos no `main.js`.
- Elemento apagado não sai do arquivo (`deleted: true`), para o merge saber que foi apagado.
- Merge por elemento: `version` maior vence, empate decide pelo `nonce` maior.
- Rust sem `unwrap`/`expect` fora dos testes. TypeScript em modo estrito, com `noUncheckedIndexedAccess`.
- Ícones: SVG de traço fino com `currentColor`, em `web/src/components/Icon.svelte`. Sem emojis na interface.

## Comandos
Rust fica em `~/.cargo/bin` (`export PATH="$HOME/.cargo/bin:$PATH"` se faltar).
- `cargo test` e `cargo clippy --workspace --all-targets` na raiz.
- `cargo fmt --all`.
- Em `web/`:
  - `npm test`: gera o WASM (modo dev) e roda o Vitest. Os testes carregam o `.wasm` real.
  - `npm run check`: svelte-check, precisa terminar com 0 erros.
  - `npm run dev`: gera o WASM e abre em http://localhost:5173.
  - `npm run build`: gera o WASM em release e o site em `web/dist/`.
- Em `obsidian/` (precisa também do `npm install` em `web/`):
  - `npm test` e `npm run check`, como na web.
  - `npm run build`: gera `obsidian/dist/` (`main.js`, `styles.css`, `manifest.json`).
  - `npm run test:e2e`: depois do build, roda o `main.js` no Chrome instalado, com a API do Obsidian imitada (`e2e/fakeObsidian.js`).
- Em `mcp/` (precisa também do `npm install` em `web/`): `npm test`, `npm run check`, `npm run build` (gera `dist/draw4fun-mcp.js`, um arquivo só) e `npm run login`.
- Produção: `Dockerfile` na raiz (Rust → WASM, Vite, Caddy servindo `web/dist` na porta `$PORT` e repassando `/api` ao Node, que inicia o Caddy), usado pelo Railway. Versões do wasm-pack e do wasm-bindgen-cli ficam fixas no Dockerfile; ao subir o `wasm-bindgen` no `Cargo.lock`, suba lá também.
- O WASM gerado vai para `web/src/lib/core/pkg/`, fora do git. Ele sai de `scripts/build-wasm.sh`.

## Arquitetura da web
```
web/src/lib/core/   loadCore, newBoard, boardFromJson: único lugar que importa o WASM
web/src/lib/editor  ferramentas (seleção, mão, retângulo, seta, boneco, lápis, texto, borracha), ponteiros, rodinha e pinça
                    -> mudanças no Board ou na câmera (sem DOM, testado)
web/src/lib/text    fonte manuscrita (Kalam, empacotada) e medida de texto
web/src/lib/selection moldura de seleção e alças de redimensionar (editor e renderer usam a mesma conta)
web/src/lib/camera  câmera do canvas infinito (tela <-> mundo, zoom em torno de um ponto)
web/src/lib/path    decodifica o caminho achatado que vem do Rust
web/src/lib/renderer desenha no Canvas 2D, com cache de Path2D por versão do elemento; também exporta selecionados como PNG
web/src/lib/boards  quadros e espaços no IndexedDB (store), contas de conteúdo pelo núcleo (content)
web/src/lib/storage salvamento automático com atraso + cópia de emergência síncrona ao fechar a aba
web/src/lib/images  imagens: leitura (upload, colar, arrastar), redução das grandes, chave pelo conteúdo
web/src/lib/drive/  Google Drive: api (REST v3), auth (token pelo servidor), sync (motor: espaços, quadros e conteúdo), controller (quando sincronizar)
web/src/lib/mermaid  Mermaid -> SVG (elementos editáveis ou imagem), modelos dos 5 tipos de diagrama
web/src/lib/plainDiagram  texto simples em português -> código Mermaid (fluxograma ou sequência)
web/src/lib/diagramShapes  lê o SVG do Mermaid e devolve caixas, linhas, setas e textos
web/server/          login com Google: auth (rotas), node (adaptador), main (produção)
web/src/components/BoardsPanel  painel de quadros, espaços e lixeira
web/src/components/DiagramDialog  janela de diagrama: código Mermaid com prévia ao vivo
web/src/App.svelte  liga tudo: canvas, barra de ferramentas, zoom, status
```
