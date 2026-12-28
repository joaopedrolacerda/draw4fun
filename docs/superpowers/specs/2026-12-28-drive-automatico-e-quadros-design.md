# Drive sempre ligado, vários quadros e espaços de trabalho

Aprovado em conversa em 2026-12-28.

## Por quê
Desenhos se perdem hoje. O objetivo é poder confiar que nada some e, sobre isso, ter vários
quadros organizados em espaços. A causa exata da perda não foi confirmada por quem usa; estas
são as falhas encontradas no código:
- O token do Drive dura ~1 h e fica no `sessionStorage`: depois disso nada é enviado sem um clique.
- Duas abas gravam a mesma chave do IndexedDB, e a última a gravar apaga o que a outra fez.

## Entrega 1: Drive sempre ligado
- Entrar com Google uma vez por aparelho; o acesso se renova sozinho até sair ou o Google cancelar.
- Mudança gravada no navegador na hora e no Drive segundos depois; sem internet, espera e envia na volta.
- Abas abertas juntam as mudanças pelo merge do núcleo em vez de se sobrescrever.
- Aviso bem visível quando algo está sem ir para o Drive.
- Servidor pequeno junto do site no Railway, sem banco e sem receber desenhos.

## Entrega 2: quadros e espaços
- Painel lateral com espaços e seus quadros, com a hora da última mudança.
- Criar, renomear, mover, duplicar e apagar quadros; criar espaços. Apagados ficam 30 dias na lixeira.
- Cada espaço é uma pasta no Drive (dentro de "draw4fun"); cada quadro, um arquivo.
- O quadro atual (local e do Drive, mesmo arquivo) vira o primeiro do espaço "Pessoal".

## Fora
- Plugin do Obsidian: comportamento igual. Compartilhar quadros e edição ao vivo entre pessoas.

## Restrições
- Merge e formato continuam no `core`; `schemaVersion` continua 1.
- Escopo continua `drive.file`; login por redirecionamento, nunca pop-up.
- Migrações do tempo do Rabisco continuam funcionando.
- Nunca sobrescrever arquivo ilegível, local ou remoto.

## Abordagens
1. **Código OAuth com servidor pequeno (escolhida):** renova sem clique. Custa um segredo no
   Railway e um processo a mais.
2. Só navegador, redirecionando sozinho quando o token vence: sem servidor, mas interrompe o
   desenho a cada hora e depende da sessão do Google.
3. Guardar os desenhos em servidor próprio: exige banco e contas, e o Drive já cumpre o papel.

## Decisões de quem constrói
- O refresh token fica num cookie `HttpOnly`, `Secure`, `SameSite=Lax`, cifrado com segredo do
  servidor. O navegador só recebe o token de acesso, de curta duração.
- O servidor confere `state` e a origem dos pedidos.
- O app no Google Cloud precisa estar "Em produção": em "Teste", o acesso vence em 7 dias.
- A entrega 1 fica pronta e testada antes da 2.
