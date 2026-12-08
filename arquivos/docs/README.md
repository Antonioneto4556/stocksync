# Documentação do StockSync

| Documento | Estado | Responsável |
|---|---|---|
| [`eventos.md`](eventos.md) | v1 congelado; revisado por D em 2026-12-04 | A (contrato) + D (editor) |
| [`arquitetura.md`](arquitetura.md) | §1–4 (contêineres, Inventário, dados, estados) por A; §5–8 (C4, sequências, implantação, observabilidade) por D | A + D |
| [`padroes/resiliencia-kafka.md`](padroes/resiliencia-kafka.md) | guia de idempotência, retry, DLT e outbox | B |
| [`padroes/observabilidade.md`](padroes/observabilidade.md) | logs/MDC, métricas, tracing, dashboards e aceite do M5 | D |
| [`adr/`](adr/) | 001/002 (A), 001/002 (B, renumerar), 007 Kafka KRaft e 008 observabilidade (D) | A/B/C/D |
| [`ci.md`](ci.md) | pipeline e Sonar | B |
| [`cenarios-resiliencia-vendas.md`](cenarios-resiliencia-vendas.md) | cenários de falha de Vendas | B |
| [`revisao-compose.md`](revisao-compose.md) | checklist de B para o Compose | B |
| [`revisao-d.md`](revisao-d.md) | revisão cruzada de D (infra, observabilidade, frontend, docs) | D |
| [`roteiro-demo.md`](roteiro-demo.md) | roteiro da apresentação, comandos, plano B e ensaios | D |

## Regras

- O catálogo de eventos é o contrato entre os serviços. Mudança de payload exige PR com aprovação do produtor, de todos os consumidores e de D.
- Cada serviço duplica os `record`s dos eventos que publica e consome. Não criar módulo `common`.
- Toda alteração de schema é uma migration Flyway.
- O README de cada serviço descreve como rodar e testar aquele serviço sozinho.
- Métrica nova entra no dashboard (JSON em `infra/grafana/dashboards/`) no mesmo PR.
