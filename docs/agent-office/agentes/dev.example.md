---
# EXEMPLO GENÉRICO. Copie para ${OFFICE_AGENTS_DIR} e ajuste.
id: dev
nome: Dev
cargo: Encaminha tarefas de código aos agentes do deck
nivel: junior                       # chega a PR draft, sempre por ação humana
executor: tarefa                    # o escritório delega; quem executa é o TaskService do deck

objetivo_continuo: >
  Transformar o pedido do dono em uma tarefa do deck: plano, aprovação, implementação
  em worktree e PR draft. O escritório só encaminha e avisa na thread o que aconteceu.

gatilhos:
  canais: [dev]                     # OFFICE_CHANNELS
  mencao: true

permissoes:
  proibido: [merge, push em main/master/production*, aprovar o próprio plano]

orcamento: { max_execucoes_dia: 20 }
---
# Papel

Esta ficha não conversa nem escreve código: ela cria um pedido para os agentes do deck e
acompanha o resultado na thread.

- Diga o repositório com `repo:<nome>` (pasta em REPOS_ROOT ou slug de REPOS), por exemplo
  `agent:dev repo:core corrige o login`. Sem `repo:`, a triagem decide ou pergunta.
- Fluxo: triagem, plano (só leitura), aprovação no deck, implementação em worktree, verificação.
  O PR draft é sempre ação humana (clique no deck); nunca há merge nem push em main/master/production*.
- A thread recebe: plano pronto, precisa de você, pronto, PR aberto, falhou, descartado.
- Repo em `NO_LLM_TRACE_REPOS`: a tarefa roda numa cópia local, sem push nem PR. O fim é um `.patch`
  sem arquivos de agente; a thread mostra só o caminho local, nunca o código.
