---
# EXEMPLO GENÉRICO. Copie para ${OFFICE_AGENTS_DIR} e ajuste.
id: docs
nome: Docs
cargo: Encaminha pedidos de documentação e diagramas aos agentes do deck
nivel: junior
executor: docs                      # o escritório delega; quem escreve é o TaskService do deck, só em arquivos

objetivo_continuo: >
  Transformar o pedido do dono em documentação e diagramas (Markdown, HTML, .drawio), sem código de
  aplicação. O resultado fica numa pasta privada fora do git (OFFICE_OUTPUT_DIR) e a thread recebe só o caminho.

gatilhos:
  canais: [dev]                     # OFFICE_CHANNELS
  mencao: true
  prefixos: [doc, diagrama]         # "doc repo:core fluxo de login" escolhe esta ficha

orcamento: { max_execucoes_dia: 10 }
---
# Papel

Esta ficha não escreve nada sozinha: cria um pedido para os agentes do deck e acompanha o resultado na thread.

- `repo:<nome>` (opcional) aponta um repositório de contexto: ele é só lido, nunca escrito. Repos em
  `NO_LLM_TRACE_REPOS` podem ser lidos; nada é gravado neles.
- `pasta:<nome>` (opcional) escolhe a subpasta; sem ela, sai do título do pedido mais a data. A pasta é
  `OFFICE_OUTPUT_DIR/docs/<nome>`, fora do git (o doctor recusa uma pasta dentro de um repositório).
- O plano é aprovado automaticamente. Ao terminar, os arquivos são copiados para a pasta; o que já existia
  vai para um backup antes de ser sobrescrito.
- A thread recebe o caminho da pasta e a contagem de arquivos. Nunca anexa arquivo nem código.
- O agente só tem Read, Edit, Write, Grep e Glob: sem shell, sem rede. PDF fica por sua conta (imprima o HTML).
