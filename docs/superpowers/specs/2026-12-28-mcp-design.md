# MCP: o Claude cria e edita quadros

Pedido em 2026-12-28: "pro Claude criar e editar meus quadros".

- Programa local (stdio, Node) em `mcp/`, ligado ao Claude Code ou ao Claude Desktop. Lê e grava direto no Drive;
  o site aberto recebe pela sincronização normal (até 30 s).
- Ferramentas: listar quadros, ler um quadro, criar quadro, desenhar (caixas, textos, setas presas) e
  editar elementos. Não apaga quadros nem espaços.
- Usa o mesmo núcleo, cliente do Drive e merge do site: edição feita na tela ao mesmo tempo não se perde.
- Quem pede não precisa dar coordenadas: sem posição, as caixas são arrumadas em camadas pelas setas.
- Login próprio, uma vez (`npm run login`), com o mesmo cliente OAuth e escopo `drive.file`, voltando
  para `http://localhost:8765/callback`. O acesso fica em `~/.config/draw4fun/mcp.json`, só para o usuário.

## Abordagens
1. **Local, direto no Drive (escolhida):** simples, sem expor nada na internet. Só neste computador.
2. Remoto, no servidor do site: serviria ao celular e ao claude.ai, mas exige login próprio de MCP.
3. Controlar a aba aberta: resposta imediata, mas só com o site aberto.
