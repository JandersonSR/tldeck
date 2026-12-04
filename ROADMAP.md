# Roadmap

What comes next, roughly in order. Open an issue to discuss any item or suggest another. *Português abaixo.*

## Next (v0.5)
- **Configurable daily format** (the template the daily parser reads).
- **`TLDECK_*` environment variables**, with the `AGENT_BOARD_*` names still accepted.

## Delivered
- **Weekly report** with kaizen proposals (`G K`).
- **Inbound webhooks** (local listener, signed requests, off by default).
- **SLOs and error budgets** from Prometheus, Grafana, incidents or infra alerts.
- **Service catalog** (local file, owners as team or role), **dependency and secret health** (read-only counts), **FinOps** (AI cost plus opt-in cloud billing, Heroku manual), **phone approvals** (owner reactions on a private channel, never merge) and **learning themes** (by theme, never by person).
- **Prebuilt package** (`npx tldeck`) and a **Docker image**: prepared, not published (the package stays private; the compose file publishes on `127.0.0.1` only).
- Also: risk-routed review, authorize merge (off by default), traceability, WIP and stale PRs, CI health.

## Later
- **More inbound sources:** Slack and email, and a Datadog metrics source for SLOs (GitHub, Grafana and generic webhooks are already delivered).
- **Publishing** the package and the image, once the owner decides the name and what to include.
- **Heroku cost** through its API (today manual), after checking scope and units.
- **Team mode:** a read-only shared view of team flow and DORA, without anyone's personal queue.

## Not planned
- A hosted service. TLDeck stays local-first.
- Ranking people, or scoring a person by learning themes, costs or ownership. Metrics measure the process, never individuals.
- Merging from the phone.

---

## Português

**Entregue:** relatório semanal com propostas kaizen (`G K`); webhooks de entrada (porta local, assinados, desligados por padrão); SLOs e orçamento de erro (Prometheus, Grafana, incidentes ou alertas de infra); review roteada por risco; autorizar merge (desligado por padrão); rastreabilidade; WIP e PRs parados; saúde do CI; catálogo de serviços; saúde de dependências e segredos; FinOps; aprovar pelo celular (reações do dono, nunca merge); temas de capacitação (por tema, nunca por pessoa); `npx tldeck` e Docker (preparados, não publicados).

**Próximo (v0.5):** formato da daily configurável; variáveis `TLDECK_*` aceitando as antigas.

**Depois:** mais fontes de entrada (Slack e e-mail) e Datadog como fonte de métricas dos SLOs; publicar o pacote e a imagem; custo do Heroku pela API; modo time (visão compartilhada só leitura).

**Fora dos planos:** serviço hospedado, ranking de pessoas e merge pelo celular.
