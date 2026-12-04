# Roadmap

What comes next, roughly in order. Open an issue to discuss any item or suggest another. *Português abaixo.*

## Next (v0.5)
- **Configurable daily format** (the template the daily parser reads).
- **`TLDECK_*` environment variables**, with the `AGENT_BOARD_*` names still accepted.

## Delivered
- **Weekly report** with kaizen proposals (`G K`).
- **Inbound webhooks** (local listener, signed requests, off by default).
- **SLOs and error budgets** from Prometheus, Grafana, incidents or infra alerts.
- Also: risk-routed review, authorize merge (off by default), traceability, WIP and stale PRs, CI health.

## Later
- **More inbound sources:** Slack and email, and a Datadog metrics source for SLOs (GitHub, Grafana and generic webhooks are already delivered).
- **Dependency health** across repositories (vulnerabilities and outdated packages).
- **Prebuilt package** (`npx tldeck`) and a Docker image.
- **Team mode:** a read-only shared view of team flow and DORA, without anyone's personal queue.

## Not planned
- A hosted service. TLDeck stays local-first.
- Ranking people. Metrics measure the process, never individuals.

---

## Português

**Entregue:** relatório semanal com propostas kaizen (`G K`); webhooks de entrada (porta local, assinados, desligados por padrão); SLOs e orçamento de erro (Prometheus, Grafana, incidentes ou alertas de infra); review roteada por risco; autorizar merge (desligado por padrão); rastreabilidade; WIP e PRs parados; saúde do CI.

**Próximo (v0.5):** formato da daily configurável; variáveis `TLDECK_*` aceitando as antigas.

**Depois:** mais fontes de entrada (Slack e e-mail) e Datadog como fonte de métricas dos SLOs; saúde das dependências; pacote pronto (`npx tldeck`) e imagem Docker; modo time (visão compartilhada só leitura).

**Fora dos planos:** serviço hospedado e ranking de pessoas.
