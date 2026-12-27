# Texto na linha, mapa mental e bibliotecas do Excalidraw

Aprovado em 27/12/2026. Vale para o site e para o plugin do Obsidian (mesmo `App.svelte`).

**Objetivo:** pensar e montar diagramas no draw4fun sem precisar abrir o Excalidraw.

## O que faz
1. **Texto na linha.** Clique duplo (ferramenta de seleção) ou Enter numa linha/seta abre o texto no meio dela.
   Acompanha mover e esticar; a linha fica interrompida atrás. Esvaziar remove só o texto.
2. **Mapa mental.** Um botão cria a ideia central. Tab cria um ramo, Enter um irmão, clique duplo edita.
   Os ramos se arrumam sozinhos. Arrastar, copiar ou apagar uma ideia leva os ramos dela.
3. **Bibliotecas.** Painel com miniaturas; importa `.excalidrawlib` ou busca no catálogo público. O desenho
   entra como elementos editáveis. As bibliotecas ficam em cada aparelho, não no quadro.
   Formas fechadas passam a ter preenchimento.

## Abordagens
- **Mapa mental: ideias ligadas pelo núcleo (escolhida)** ou lista com recuo virando desenho pronto (mais
  simples, mas teria que ser refeito ou ajustado à mão a cada mudança).
- **Biblioteca: elementos editáveis (escolhida)** ou imagem (fiel, mas não dá para editar nem recolorir).

## Decisões de construção
- Nada de tipo novo de elemento: só campos opcionais (`style.fillColor`, `label` na seta, `mind` no elemento).
  Assim `schemaVersion` continua 1 e uma versão antiga ainda abre o arquivo (sem mostrar os campos novos, e
  perdendo-os nos elementos que ela gravar).
- A linha entre duas ideias não é um elemento: sai da posição delas na hora de desenhar.
- `mind { parent, order, dx, dy }`: `dx, dy` é o quanto a pessoa arrastou em relação ao lugar automático.
- O merge não rearruma o mapa (criaria uma mudança nova a cada sincronização); a próxima edição rearruma.

## Fora
Ramos para a esquerda, trocar uma ideia de pai, tracejado, texto girado e imagens dentro de bibliotecas.
