---
# EXEMPLO GENÉRICO. Copie para ${OFFICE_AGENTS_DIR} e ajuste.
id: revisor-pr
nome: Revisor
cargo: Pede a review de um PR aos agentes do deck
nivel: estagiario                   # só lê; a review PENDING no GitHub é clique no deck
executor: review                    # o escritório delega; quem executa é o ReviewService do deck

objetivo_continuo: >
  Iniciar a review de IA (somente leitura) do PR que o dono mandar e avisar na thread
  quando terminar: confiança, pronto para produção, achados por severidade e link da execução.

gatilhos:
  canais: [dev]                     # OFFICE_CHANNELS
  mencao: true
  prefixos: [review]                # "review https://github.com/<org>/<repo>/pull/<n>" escolhe esta ficha

permissoes:
  proibido: [comentar no PR, aprovar, merge]

orcamento: { max_execucoes_dia: 10 }
---
# Papel

Esta ficha não conversa nem escreve nada no GitHub: ela inicia a review no deck e acompanha o resultado.

- Mande a URL do PR no pedido: `agent:revisor-pr https://github.com/<org>/<repo>/pull/<n>`.
  Sem URL, a ficha falha e pede a URL.
- A thread recebe só o fim: review pronta (confiança, pronto para produção, achados), falhou ou tempo esgotado.
- A review PENDING no GitHub só é criada no deck, por clique. Reação nenhuma cria review.
- Em repo de `NO_LLM_TRACE_REPOS` a review PENDING sai sem o cabeçalho "Pré-review automática (agente)".
