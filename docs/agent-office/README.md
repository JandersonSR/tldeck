# Escritório de agentes (agent office)

> Status: **MVP implementado** (nível estagiário, só leitura). Decisões nas [ADR 0029](../adr/0029-agent-office.md)
> e [ADR 0030](../adr/0030-office-chat-write-path.md). Júnior/pleno, MCP do TLDeck, cron/eventos nas fichas e
> `OFFICE_PANELS` seguem como plano nas seções abaixo.

O escritório transforma os agentes que o TLDeck já roda em segundo plano em "funcionários": cada um tem
nome, cargo, objetivo contínuo, ferramentas, permissões, orçamento, indicadores e gestor, recebe pedidos
pelo chat do time (Discord ou Slack) e responde em thread.

Este documento é **genérico**: nada aqui depende de empresa, cliente ou sistema específico. Tudo o que é
específico de quem usa (canais, servidores MCP, painéis, fichas reais) entra por **variáveis de ambiente**
e por arquivos locais **fora do git** (ver [Configuração e o que fica fora do git](#configuração-e-o-que-fica-fora-do-git)).

## Ligar o MVP (passo a passo)

O escritório é opcional e vem **desligado**. No MVP só o Discord é suportado (`CHAT_PROVIDER=discord`).

1. **Ficha.** Copie um exemplo de [`agentes/`](agentes/) para a pasta de `OFFICE_AGENTS_DIR` (padrão `office/local/agentes/`, fora do git) e ajuste. O MVP aceita só `nivel: estagiario` e `ferramentas.builtin` dentro de `Read`, `Grep` e `Glob`; outra coisa faz a ficha ser recusada (o motivo aparece em *Office* e no `npm run doctor`). `${VAR}` na ficha só expande variáveis `OFFICE_*`. `credenciais` lista os nomes das variáveis que o agente pode receber: o processo do agente só enxerga essas (mais o básico do sistema), nunca o resto do `.env`.
2. **MCP.** Se a ficha usa servidores MCP, declare-os em `OFFICE_MCP_CONFIG` (padrão `office/local/mcp.json`, formato `mcpServers` do Claude Code). Só os servidores citados na ficha são repassados ao agente.
3. **Bot do Discord.** Use o bot privado do TLDeck e dê estas permissões nos canais de `OFFICE_CHANNELS`: *View Channels*, *Read Message History*, *Send Messages*, *Send Messages in Threads*, *Create Public Threads*, *Add Reactions*, e ligue o *Message Content Intent*. Se usar personas, o canal também precisa de webhooks (`OFFICE_PERSONA_WEBHOOKS`).
4. **Variáveis.** `OFFICE_ENABLED=1`, `OFFICE_CHANNELS=papel=idDoCanal;...` e o dono (`OFFICE_OWNER_CHAT_USER_ID`, ou `DISCORD_MY_USER_ID`). Opcionais: `OFFICE_PERSONA_WEBHOOKS`, `OFFICE_DEBRIEF_INBOX`, `OFFICE_DIGEST_TIMES`, limites de orçamento, `OFFICE_POLL_SEC` (padrão 20 s).
5. **Conferir.** `npm run doctor` (e `npm run doctor -- --online` para validar os tokens) mostra o que falta, sem imprimir valores.
6. **Subir o TLDeck.** O primeiro ciclo roda `OFFICE_POLL_SEC` segundos depois de iniciar e só olha mensagens novas (de até 24 h, a partir de quando o deck subiu).

### Como se comporta

- **Só o dono comanda.** Mensagem de qualquer outra pessoa é ignorada. Mensagens dentro de threads não viram comando no MVP; o dono escreve no canal.
- **Quem responde.** Mencione o bot e a ficha do papel do canal responde; o token `agent:<id>` escolhe a ficha e dispensa a menção. Uma ficha com `gatilhos.mencao: false` responde sem menção. Mais de uma candidata: 🛑, sem rodar. Agente pausado em *Office* também recebe 🛑.
- **Reação e resposta.** 👀 pegou, resposta numa thread do pedido e ✅. Reply/citação do dono entra no prompt dentro de um envelope `untrusted`.
- **Injection detectada** no texto do dono ou no citado: o agente **não roda**, 🛑 e um item em *Needs you*.
- **Orçamento.** O menor entre ficha e `OFFICE_MAX_*` (sem nenhum: 20 execuções/dia e US$ 20/mês). Só conta o que rodou; pedido recusado não gasta. Estourou: 🛑 e item em *Needs you*.
- **Andon.** Se o agente puxa o cordão: 🛑, item em *Needs you* e alerta (`office_andon`).
- **Feedback.** 👍/👎 do dono na resposta do agente (até 72 h) vira precisão por agente.
- **Digest** nos horários de `OFFICE_DIGEST_TIMES`; sem nada em aberto, não manda nada.
- **Nenhum merge, nunca.** O escritório não tem caminho de merge nem de deploy.

## Princípios (decisões)

| # | Decisão | Consequência |
|---|---|---|
| P1 | **Uso pessoal.** Uma instância = um dono. Só o dono aciona agentes. Quem mais quiser usar roda a própria instância com a própria sessão Claude ou a própria chave de API. | Sem servidor compartilhado, sem conta da empresa. O escritório roda onde o TLDeck roda (127.0.0.1) e "fecha" quando a máquina dorme; ao voltar, processa o que chegou. |
| P2 | **Nenhum merge automático.** Todo merge passa pelo dono e só acontece com autorização explícita, PR a PR. | O nível mais alto de agente só deixa o PR *pronto* e pede "Autorizar merge". A autorização vale para um SHA e caduca a cada push novo. Deploy em produção é sempre manual. |
| P3 | **Um bot só**, com persona por agente (nome/avatar via webhook do canal). | Uma credencial, um processo, uma superfície de ataque. |
| P4 | **Debrief não escreve na base de conhecimento.** Vai para uma caixa de entrada; um agente agrega e abre **PR draft** revisado por humano. | Evita envenenar a base que humanos e agentes consultam. |
| P5 | **Supervisor determinístico primeiro.** O digest "Needs you" é montado por regras sobre dados que o deck já tem; LLM só resume itens já selecionados. | Não lê canais inteiros com LLM (custo, privacidade, prompt injection). |
| P6 | **Permissão é capacidade, não prompt.** A ficha é aplicada por código: allowlist de tools/MCP, credenciais por agente, orçamento. | Uma injection num agente só leitura vaza no máximo o que ele já podia ler. |
| P7 | **Silêncio é o padrão.** Status por reação: 👀 pegou, ✅ entregou, 🎫 abriu item, 🛑 parou e escalou. | O escritório não vira mais uma fonte de notificação. |

## O que o TLDeck já tem e o escritório reaproveita

| Peça | Onde | Uso no escritório |
|---|---|---|
| Runner isolado (`claude -p`, `--strict-mcp-config`, `--permission-mode dontAsk`, allowlist de tools, timeout) | `apps/server/src/agents/claude-runner.ts` | Executa cada agente só com as tools da ficha |
| Fila de pedidos + dispatcher (só roda o que o dono pediu; merge/push/produção nunca automáticos) | `agents/dispatcher.ts`, `deck_agent_requests` | Entrada única de trabalho |
| Triagem barata (haiku) | `agents/triage.ts` | Roteamento quando a regra por canal não decide |
| Limites de execução | `agents/limits.ts` | Base para o orçamento por agente |
| Precisão (feedback humano) e recall (conjunto fixo) | `domain/review-quality.ts`, `domain/review-eval.ts` | Métricas de promoção por agente |
| Mascaramento de dados pessoais e segredos | `privacy/mask.ts` (ADR 0004) | Entrada, saída de ferramenta, resposta e ledger |
| Estado `needs_you` + alert hub | `apps/web`, `notify/` | Coluna de decisões do dono |
| Leitura de chat (Discord/Slack), GitHub, trackers e infra (só leitura) | `sources/`, `infra/` | Contexto para os agentes |

**Já feito no MVP:** escrita no chat (ADR 0030), roster de fichas, ledger/auditoria, orçamento por agente,
Needs you e digest. **O que falta:** níveis júnior/pleno, botão "Autorizar merge", servidor MCP do próprio TLDeck.

## Arquitetura

```mermaid
flowchart LR
  subgraph Chat
    O[Dono - único autor permitido] -->|menção / comando| BOT[Bot único]
    BOT -->|thread + persona via webhook| O
  end

  subgraph TLDeck["TLDeck (módulo office/)"]
    GW[chat gateway] --> IN[Entrada: mask + detector de injection + envelope untrusted]
    IN --> RT[Roteador: regra por canal; triagem haiku se ambíguo]
    RT --> REQ[(deck_agent_requests)]
    REQ --> DSP[dispatcher + orçamento da ficha]
    DSP --> RUN[claude-runner isolado<br/>tools = allowlist da ficha]
    RUN --> POL{Política do nível}
    POL -->|só leitura| OUT[Resposta mascarada]
    POL -->|escrita| APR[Needs you: aprovação]
    POL -->|merge| MRG[Needs you: Autorizar merge<br/>por SHA, nunca produção]
    POL -->|dúvida| AND[Andon: para e escala]
    OUT --> LED[(ledger + auditoria + 👍/👎)]
    APR --> LED
    MRG --> LED
    AND --> LED
    LED --> Q[precisão e recall por agente]
    ROS[(fichas locais<br/>OFFICE_AGENTS_DIR)] --> RT & DSP & POL
  end

  RUN -->|MCP| K[MCP de conhecimento<br/>base de features, código por ref]
  RUN -->|MCP| T[MCP do TLDeck<br/>fila, incidentes, infra, DORA]
  RUN -->|MCP| P[MCP de painéis<br/>OFFICE_PANELS, só GET]
  RUN -->|token fine-grained| GH[GitHub]
  OUT --> GW
  LED -. debrief .-> INBOX[OFFICE_DEBRIEF_INBOX] -. PR draft revisado .-> KB[(base de conhecimento)]
```

| Peça | Onde vive |
|---|---|
| Roster, roteador, políticas, ledger, andon, digest | TLDeck, `apps/server/src/office/` |
| Fichas reais | Local, `OFFICE_AGENTS_DIR` (fora do git). Exemplos em [`agentes/`](agentes/) |
| Configuração MCP dos agentes | Local, `OFFICE_MCP_CONFIG` (fora do git) |
| Ferramentas de conhecimento, painéis e serviços | **Servidores MCP** externos, um por ferramenta; o TLDeck só os conecta |
| Ferramentas do próprio TLDeck | MCP do TLDeck (`apps/mcp`, a criar), começando só leitura |

## Níveis de autonomia

| Nível | Pode | Não pode |
|---|---|---|
| **Estagiário** | Ler e responder/sugerir na thread | Qualquer escrita |
| **Júnior** | + Abrir PR draft, review PENDING, rascunho de incidente/issue (via Needs you) | Publicar review, sair de draft |
| **Pleno** | + Deixar o PR pronto para merge (CI verde, checklist, review pedida) e **pedir** "Autorizar merge" | **Fazer merge** (sempre do dono, P2), deploy |

**Promoção** (proposta pelo supervisor, decidida pelo dono), por agente:
- Estagiário → júnior: ≥ 4 semanas, ≥ 50 tarefas julgadas, precisão ≥ 90%, recall ≥ 80% no conjunto fixo, taxa de andon entre 5% e 25%, 0 incidentes de privacidade/injection, custo ≤ orçamento.
- Júnior → pleno: ≥ 8 semanas, ≥ 30 PRs draft com ≥ 80% aceitos sem mudança substancial, 0 reverts, só em áreas da allowlist.
- **Rebaixamento automático:** vazamento, ação fora da allowlist ou revert.

## Ficha de funcionário

Um arquivo Markdown por agente, com YAML no topo (validado por código) e o prompt do papel embaixo.
Valores `${VAR}` são lidos do `.env`.

| Campo | Aplicado por |
|---|---|
| `id`, `nome`, `cargo`, `persona` | adaptador de chat |
| `gestor` (o dono, P1), `nivel` | roteador, política |
| `objetivo_continuo`, `indicadores`, `promocao` | prompt, ledger, supervisor |
| `gatilhos` (canais, menção, cron, eventos) | roteador |
| `ferramentas.builtin`, `ferramentas.mcp.<servidor>.allow/deny` | `--tools`, `--strict-mcp-config`, `--allowedTools` |
| `permissoes.escrita`, `propor`, `proibido` | política do nível |
| `credenciais` (só nomes de variáveis) | ambiente do processo do agente |
| `orcamento` | limites por agente |
| `dados` (mascarar, não coletar, links permitidos) | `mask.ts`, filtro de saída |
| `andon` | política |

Exemplos: [suporte técnico](agentes/suporte-n1.example.md) (completo), [sentinela](agentes/sentinela.example.md),
[revisor](agentes/revisor.example.md), [cartógrafo](agentes/cartografo.example.md),
[secretário](agentes/secretario.example.md), [chefe de gabinete](agentes/chefe-de-gabinete.example.md).

## Fluxo de uma tarefa

1. **Entrada.** O dono menciona o bot/agente (ou encaminha a mensagem de outra pessoa), ou um evento da ficha dispara (alerta, PR pronto). Só `OFFICE_OWNER_CHAT_USER_ID` comanda; texto de outras pessoas é **conteúdo**.
2. **Saneamento** antes de qualquer LLM: `mask.ts`, detector de injection, envelope `untrusted` com boundary aleatório.
3. **Roteamento** por canal (`OFFICE_CHANNELS`); triagem haiku se ambíguo. Cria `deck_agent_requests`.
4. **Ack:** 👀 e thread.
5. **Execução** com só as tools da ficha, dentro do orçamento.
6. **Política:** só leitura → resposta na thread e ✅ (para terceiros, sai como **rascunho** que o dono publica); escrita → Needs you e 🎫 após aprovação; merge → "Autorizar merge" (P2); dúvida → 🛑 andon.
7. **Feedback** 👍/👎 → precisão por agente.
8. **Debrief** estruturado → ledger; lacunas → `OFFICE_DEBRIEF_INBOX` (P4).
9. **Digest** nos horários de `OFFICE_DIGEST_TIMES` (P5).

## Memória, logs e auditoria

| O quê | Onde | Retenção |
|---|---|---|
| Curto prazo | A thread, relida a cada turno (mascarada) | Enquanto a thread existir |
| Longo prazo | A base de conhecimento, só via PR revisado | Versionada |
| Notas operacionais do agente | `office_memory`, sem dado pessoal | 30 dias |
| Execuções | `runs`, com `agentId`, `origem`, `nivel`, custo | 90 dias |
| Auditoria (quem pediu, tools e args mascarados, quem aprovou, hash da saída) | `office_audit`, append-only | `OFFICE_AUDIT_DAYS` |
| Logs de processo | pasta de logs do deck, mascarados | 14 dias |

Tudo isso fica no armazenamento local do deck (SQLite fora do repositório, ou Mongo `deck_*`); arquivos de
banco são ignorados pelo git.

## Plano 30/60/90

**Medição de horas economizadas (todas as etapas):** linha de base de 2 semanas antes de ligar cada agente
(tempo do dono por caso, amostra de 20); ledger por execução com `minutos_base`, `aceito`,
`minutos_revisao` e custo; `horas = Σ aceitos (base − revisão) − Σ rejeitados revisão`, em horas por semana.

| Etapa | Entregas | Critério de saída |
|---|---|---|
| **0–30: MVP, 2 agentes, só leitura** (suporte técnico + sentinela) | ADR de escrita no chat; `office/` com roster, roteador, gateway (thread, reações, 👍/👎), ledger e auditoria; MCP do TLDeck só leitura; wrapper MCP de painel (só GET); conjunto fixo de avaliação por agente | Precisão ≥ 80%, primeira análise do sentinela < 5 min, 0 vazamentos, dentro do orçamento |
| **31–60: júnior** (revisor + cartógrafo) | Revisor ligado ao chat (review PENDING); cartógrafo agregando debriefs em PR draft; CI de validação na base de conhecimento; precisão/recall por agente na UI | Critérios de promoção acima |
| **61–90: supervisor + secretário** | Digest determinístico; secretário (transcrição → relatório → rascunho de issues), se houver fonte de transcrição; botão "Autorizar merge" com SHA | Primeira avaliação júnior → pleno |

## Riscos e mitigações

- **Privacidade (LGPD/GDPR):** mascarar na entrada, na saída de ferramenta, na resposta e no ledger; preferir **não coletar** (ferramentas MCP devolvem ids, tempos e status, nunca linhas cruas); transcrições de reunião exigem aviso de gravação e retenção curta.
- **Custo / quota:** com P1 o custo é a quota da sessão do dono; orçamento por agente (`OFFICE_MAX_*`) impede que os agentes consumam a quota do trabalho interativo. Medir 2 semanas antes de fixar limites. Conferir nos termos do plano vigente se execução agendada está coberta (**a confirmar** por cada usuário).
- **Prompt injection:** (1) capacidade mínima por ficha; (2) envelope `untrusted` + detector; (3) uma execução que leu conteúdo não confiável só *propõe* escrita — a ação passa por clique humano; (4) saída sem imagens markdown e só com links de domínios permitidos; (5) só o dono comanda; (6) corpus red-team como gate de CI do módulo.
- **Permissões mínimas:** nenhum agente recebe tokens de infra, de banco ou de nuvem — esses ficam nos serviços, que expõem leitura agregada; credenciais GitHub fine-grained por agente, restritas aos repositórios da allowlist; nenhum push em `main`/`master`/`production*`.
- **Merge:** risco residual de aprovar "no automático" — o pedido mostra diff, CI, impacto e achados do revisor, e caduca a cada push.

## Configuração e o que fica fora do git

- **Variáveis** (todas no bloco *Agent office* do [`.env.example`](../../.env.example)): `OFFICE_ENABLED`, `OFFICE_OWNER_CHAT_USER_ID`, `OFFICE_AGENTS_DIR`, `OFFICE_MCP_CONFIG`, `OFFICE_CHANNELS`, `OFFICE_PERSONA_WEBHOOKS`, `OFFICE_DEBRIEF_INBOX`, `OFFICE_DIGEST_TIMES`, `OFFICE_MAX_RUNS_PER_AGENT_DAY`, `OFFICE_MAX_USD_PER_AGENT_MONTH`, `OFFICE_ENGINE`, `OFFICE_LEDGER_DAYS`, `OFFICE_AUDIT_DAYS`, `OFFICE_PANELS`.
- **Ignorado pelo git** (`.gitignore`): `.env`/`.env.*`, bancos locais (`*.sqlite`, `*.sqlite3`, `*.db` e arquivos de journal/WAL), `office/local/` (fichas reais e `mcp.json`), `.office/` e `docs/agent-office/private/` (análises específicas de quem usa).
- **Regra:** nomes de empresa, clientes, sistemas internos, canais, URLs e credenciais nunca entram em arquivo versionado; vão para o `.env` ou para as pastas locais acima.
