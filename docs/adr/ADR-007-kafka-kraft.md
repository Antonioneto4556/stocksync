# ADR-007 — Kafka em modo KRaft com dois listeners

- **Status:** aceito
- **Data:** 2026-12-04
- **Autor:** D (infraestrutura) · revisão: C

> Numeração: ADR-001/002 já foram usados por A e por B (colisão registrada em [`docs/revisao-d.md`](../revisao-d.md)). D usa 007 e 008 para deixar 003–006 livres para C e para a renumeração.

## Contexto

A saga do StockSync depende de um único broker Kafka em desenvolvimento (Compose) e no Kubernetes local. O grupo precisa subir tudo com `docker compose up` em máquinas Windows com 8 GB para o Docker, e os serviços rodam ora em container, ora na IDE do host.

Duas escolhas estavam em aberto: usar ZooKeeper ou KRaft, e como anunciar o broker para clientes dentro e fora da rede do Docker.

## Decisão

1. **KRaft, nó único combinado** (`KAFKA_PROCESS_ROLES=broker,controller`), imagem oficial `apache/kafka:4.1.2`. Sem ZooKeeper.
2. **Dois listeners de cliente + um de controller:**

   | Listener | Bind | Anunciado como | Quem usa |
   |---|---|---|---|
   | `PLAINTEXT` | `:9092` | `kafka:9092` | containers (serviços, Kafka UI) |
   | `PLAINTEXT_HOST` | `:9094` | `localhost:9094` | serviços rodando na IDE, testes manuais |
   | `CONTROLLER` | `:29093` | — | quorum KRaft |

3. `auto.create.topics.enable=false` e `num.partitions=3`: cada serviço declara os próprios tópicos e `.DLT` com 3 partições (tabela em `docs/eventos.md` §2). Um nome de tópico errado falha na hora em vez de criar um tópico fantasma com 1 partição.
4. Fatores de replicação internos = 1 (`offsets`, `transaction state`, `share coordinator`), porque só há um broker.
5. `CLUSTER_ID` fixo no Compose, com volume nomeado `kafka-data`, para o broker reiniciar sem reformatar o log.
6. Porta 9094 publicada só em `127.0.0.1`.

## Alternativas consideradas

- **ZooKeeper + broker:** dois containers a mais, ~300 MB de RAM e um modo que o Kafka 4 removeu. Descartado.
- **Um listener só (`localhost:9092`):** funciona na IDE e quebra nos containers, porque o cliente recebe `localhost` no metadata e tenta conectar em si mesmo. É o erro mais comum de Kafka em Docker.
- **Redpanda:** compatível com o protocolo, mas o enunciado pede Kafka e o Kafka UI/Spring Kafka são testados contra o Apache Kafka.

## Consequências

- Os serviços usam `kafka:9092` no Compose/K8s e `localhost:9094` no host. Os defaults do `application.yml` de cada serviço apontam para `localhost:9094`, e o Compose sobrescreve com `KAFKA_BOOTSTRAP_SERVERS` / `SPRING_KAFKA_BOOTSTRAP_SERVERS`.
- Sem replicação: derrubar o broker para a demo de "Kafka fora" para tudo que publica direto. É exatamente o cenário que a outbox cobre (ADR-002 de B).
- No K8s (C), o mesmo desenho vira um StatefulSet de 1 réplica com Service headless, anunciando `kafka-0.kafka.stocksync.svc:9092`.
- `docker compose down -v` apaga tópicos e offsets; útil para "máquina limpa", perigoso no meio do ensaio.
