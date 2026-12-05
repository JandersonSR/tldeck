# Roadmap

What comes next, roughly in order. Open an issue to discuss any item or suggest another. *Português abaixo.*

## Next (v0.5)
- **Weekly report** generated from the board: deliveries, DORA, risks, incidents and open decisions, ready to send to leadership.
- **Configurable daily format** (the template the daily parser reads).
- **`TLDECK_*` environment variables**, with the `AGENT_BOARD_*` names still accepted.

## Later
- **More inbound events:** the signed webhook listener is in place (see `docs/agent-office`); still to come are Slack, email, and Datadog or Grafana alerts sent as events.
- **SLOs and error budgets** from a metrics source (Prometheus, Grafana or Datadog), linked to incidents.
- **Dependency health** across repositories (vulnerabilities and outdated packages).
- **Prebuilt package** (`npx tldeck`).
- **Team mode:** a read-only shared view of team flow and DORA, without anyone's personal queue.

## Not planned
- A hosted service. TLDeck stays local-first.
- Ranking people. Metrics measure the process, never individuals.

---

## Português

**Próximo (v0.5):** relatório semanal gerado pelo painel; formato da daily configurável; variáveis `TLDECK_*` aceitando as antigas.

**Depois:** mais eventos de entrada (o listener de webhooks com assinatura já existe; faltam Slack, e-mail e alertas do Datadog ou Grafana); SLOs e orçamento de erro a partir de Prometheus, Grafana ou Datadog; saúde das dependências; pacote pronto (`npx tldeck`); modo time (visão compartilhada só leitura).

**Fora dos planos:** serviço hospedado e ranking de pessoas.
