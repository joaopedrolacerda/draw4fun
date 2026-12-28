# draw4fun

Quadro branco para desenhar à mão livre, com formas de traço de esboço e canvas infinito.
O núcleo é em Rust: roda no navegador como WASM e depois no app Swift.

```bash
cd web && npm install && npm run dev
```

Veja `CLAUDE.md` para a estrutura, as regras e os comandos.

## Quadros e espaços
O botão com o nome do quadro, no canto superior esquerdo, abre o painel: criar, renomear (clique duplo),
duplicar e mover quadros entre espaços. Quadros apagados ficam 30 dias na lixeira.

## Diagramas (Mermaid)
O botão de diagrama na barra abre um menu: escrever em [Mermaid](https://mermaid.js.org/intro/syntax-reference.html)
do zero ou partir de um modelo (fluxograma, sequência, classes, estados ou entidade-relacionamento).
A janela mostra a prévia enquanto você digita; "Inserir" (ou Ctrl+Enter) põe o diagrama no quadro.
Por padrão ele entra como **elementos editáveis**: cada caixa, linha, seta e texto vira um desenho
do quadro, que dá para mover, apagar, redimensionar e editar (clique duplo no texto). Tudo entra
selecionado, para mover junto, e num passo só do desfazer. A opção "Imagem" põe o diagrama como uma
imagem só, igual à prévia. Na conversão, linhas tracejadas viram contínuas e os símbolos de ponta
que não são seta (losango das classes, "pé de galinha" do ER) viram linha simples.

## Plugin do Obsidian
Abre e edita quadros `.draw4fun` numa aba do Obsidian (só no computador). O arquivo fica no vault,
no mesmo formato do site, e não usa o Google Drive.

```bash
cd web && npm install && cd ../obsidian && npm install && npm run build
mkdir -p /caminho/do/vault/.obsidian/plugins/draw4fun
cp dist/* /caminho/do/vault/.obsidian/plugins/draw4fun/
```

No Obsidian: **Configurações → Plugins da comunidade**, permita plugins da comunidade e ative o **draw4fun**.
Para criar um quadro, use o ícone de lápis na lateral, o comando "Novo quadro" ou o botão direito numa pasta.

## MCP: o Claude e outras IAs nos seus quadros
Deixa uma IA listar, ler, criar e editar quadros, direto no seu Drive. O site aberto mostra as mudanças em até 30
segundos. Ela não apaga quadros.

### Pelo site (recomendado)
O servidor do site atende o MCP em `https://seu-dominio/mcp`. Não há o que instalar nem configurar a mais no Google: a
IA abre o navegador, você permite e entra com Google.

- **Claude Code:** `claude mcp add --transport http draw4fun -s user https://seu-dominio/mcp`, depois `/mcp` para entrar.
- **Antigravity:** ponha em `~/.gemini/config/mcp_config.json` e clique em **Authenticate** em Plugins → Installed → MCP Servers:
  ```json
  { "mcpServers": { "draw4fun": { "serverUrl": "https://seu-dominio/mcp" } } }
  ```
- **Skill:** a pasta `skills/draw4fun` ensina a IA a usar bem as ferramentas. No Antigravity, copie para
  `~/.gemini/config/skills/`. Se a IA não ler skills, cole o texto do `SKILL.md` nas instruções dela.

O servidor não guarda nada: o acesso fica cifrado no programa que você ligou, e só o servidor abre. Para cortar o acesso
de todos, remova o draw4fun em https://myaccount.google.com/connections ou saia da conta no site (os dois também
desligam o site e os links de compartilhar). Trocar `GOOGLE_CLIENT_SECRET` tem o mesmo efeito.

### No seu computador
Alternativa que não passa pelo servidor do site:

1. No Google Cloud, no cliente OAuth, acrescente `http://localhost:8765/callback` em **URIs de redirecionamento
   autorizados**, e tenha o ID e a chave secreta em `web/.env.local`.
2. Gere, entre com Google e ligue ao Claude Code:
   ```bash
   cd web && npm install && cd ../mcp && npm install && npm run build && npm run login
   claude mcp add draw4fun -s user -- node "$PWD/dist/draw4fun-mcp.js"
   ```

O acesso fica em `~/.config/draw4fun/mcp.json`, legível só pelo seu usuário.

## Estilo
Selecione um ou mais desenhos para ver o painel **Estilo**: cor do traço, preenchimento, espessura, linha contínua,
tracejada ou pontilhada, ponta, traço à mão, cantos, opacidade e camadas. O botão na barra da seleção abre e fecha.

## Tamanho do texto
Com o texto selecionado, arraste um **canto** para mudar o tamanho da letra, ou uma **lateral** para mudar a largura: o
texto quebra em linhas para caber.

## Mapa mental, texto na linha e bibliotecas
- **Mapa mental:** o botão na barra cria a ideia central. Tab cria um ramo, Enter um irmão, clique duplo ou F2
  edita. Os ramos se arrumam sozinhos e acompanham a ideia ao arrastar, copiar ou apagar.
- **Seta presa:** ao desenhar, a ponta gruda no quadrado (ou outra forma) destacado, e a seta o acompanha
  depois. Segure Ctrl/Cmd para desenhar solta; arrastar só a seta também solta.
- **Texto na linha:** com a ferramenta de seleção, clique duplo numa linha ou seta.
- **Bibliotecas do Excalidraw:** o botão de livro importa arquivos `.excalidrawlib` ou busca no
  [catálogo público](https://libraries.excalidraw.com). Clique num desenho para colocá-lo no quadro.
  As bibliotecas ficam guardadas em cada aparelho.

## Deploy (Railway)
O `Dockerfile` da raiz gera a imagem de produção em três etapas: compila o núcleo para WASM
(Rust + wasm-pack), gera o site com o Vite e serve os arquivos estáticos com o Caddy na
porta `$PORT` que o Railway informa. O Railway acha o `Dockerfile` sozinho.

1. No Railway, crie um serviço a partir do repositório do GitHub (ou use `railway up` nesta pasta).
2. Nas variáveis do serviço, crie `VITE_GOOGLE_CLIENT_ID` (ID do cliente OAuth; entra no build, então
   depois de mudar faça um novo deploy) e `GOOGLE_CLIENT_SECRET` (chave secreta do mesmo cliente).
3. Em **Settings → Networking**, gere um domínio público.
4. No Google Cloud, no cliente OAuth, acrescente o domínio em **Origens JavaScript autorizadas**
   (`https://seu-dominio`) e em **URIs de redirecionamento autorizados**
   (`https://seu-dominio/api/auth/callback`). Sem isso o login com Google é recusado.

Para testar a imagem localmente:

```bash
docker build --build-arg VITE_GOOGLE_CLIENT_ID=seu-id -t draw4fun .
docker run --rm -p 8080:8080 --env-file web/.env.local draw4fun
```

## Google Drive

Os quadros podem ser sincronizados no Google Drive de quem usa, com o escopo `drive.file`: o app só
enxerga os arquivos que ele mesmo criou. Ficam na pasta **draw4fun**, com uma pasta por espaço e um
arquivo `.draw4fun` (JSON) por quadro. Um servidor pequeno, junto do site, renova o acesso sozinho;
ele não guarda nada, e por ele só passam os quadros abertos por um link só para ver ou por uma IA (MCP).

Sem configurar o ID do cliente, o botão do Drive não aparece e o quadro fica só no navegador.

### Link só para ver
O botão ao lado do nome do quadro (ou **⋯ → Compartilhar** na lista) cria um link. Quem abre vê o quadro, arrasta e
dá zoom, sem conta e sem mudar nada; as mudanças aparecem ao recarregar. O arquivo continua privado no seu Drive: o
link leva o seu acesso cifrado, que só o servidor do site abre, e o servidor entrega só aquele quadro, sem o que foi
apagado. O link para de funcionar ao clicar em **Parar de compartilhar**, ao mover o quadro para a lixeira, ao sair
da conta Google (em qualquer aparelho) ou se `GOOGLE_CLIENT_SECRET` mudar.

### Criar o cliente OAuth (uma vez)

1. Em https://console.cloud.google.com, crie um projeto (por exemplo, "draw4fun").
2. **APIs e serviços → Biblioteca**: ative a **Google Drive API**.
3. **Google Auth Platform** (tela de consentimento):
   - **Branding**: nome do app "draw4fun" e o seu e-mail de suporte.
   - **Público**: "Externo". Clique em **Publicar app** para ficar "Em produção":
     em "Teste", o Google encerra o acesso a cada 7 dias.
   - **Acesso a dados**: adicione o escopo `https://www.googleapis.com/auth/drive.file`.
     Ele não é sensível, então não precisa de verificação do Google para publicar.
4. **Clientes → Criar cliente → Aplicativo da Web**:
   - **Origens JavaScript autorizadas**: `http://localhost:5173` (e o endereço do site publicado, quando houver).
   - **URIs de redirecionamento autorizados**: `http://localhost:5173/api/auth/callback`
     (e `https://seu-dominio/api/auth/callback`, quando houver).
5. Copie o **ID do cliente** e a **chave secreta** para `web/.env.local`:
   ```bash
   cp web/.env.example web/.env.local
   ```
   e preencha `VITE_GOOGLE_CLIENT_ID=` e `GOOGLE_CLIENT_SECRET=`.
6. Reinicie o `npm run dev`. O botão **Entrar com Google** aparece no canto superior direito.

### Como a sincronização funciona

- A cópia de trabalho é sempre a do navegador; o Drive é onde os aparelhos se encontram.
- Envia uns segundos depois de cada mudança, confere o Drive a cada 30 s e quando a aba volta ao foco.
- Se os dois lados mudaram, junta elemento por elemento pelo merge do núcleo (nada se perde;
  quando o mesmo elemento mudou nos dois, vale a mudança mais recente).
- "Entrar" leva a página para o Google e volta. Vale por aparelho, e o acesso se renova sozinho até você
  sair ou cancelar o acesso na conta Google.
- Todos os quadros são sincronizados, não só o aberto. Se algo parar de ir para o Drive, aparece um aviso.
- Várias abas podem ficar abertas, até no mesmo quadro: as mudanças se juntam.
