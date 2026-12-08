# ADR-008 — Observabilidade: Micrometer + Prometheus/Grafana + Zipkin, logs ECS

- **Status:** aceito
- **Data:** 2026-12-04
- **Autor:** D (observabilidade) · revisão: B

## Contexto

Numa saga coreografada não existe um ponto que "sabe" o estado da venda: ele está espalhado entre três serviços e seis tópicos. Para a demo e para depurar, o grupo precisa responder em segundos:

- quantas vendas estão pendentes e por quê (Inventário fora? lag?);
- se uma mensagem foi para o DLT;
- por onde passou uma venda específica.

A restrição é de recursos: tudo roda no notebook ao lado dos três serviços, três Postgres e o Kafka.

## Decisão

1. **Métricas:** Micrometer com registry Prometheus em cada serviço (`/actuator/prometheus`), tag comum `application`, métricas de negócio com prefixo `stocksync.` (tabela em [`padroes/observabilidade.md`](../padroes/observabilidade.md)). Prometheus faz scrape a cada 5 s, com um job por serviço.
2. **Dashboards como código:** Grafana provisionado por arquivo (datasources e 3 dashboards em JSON versionado). Nada é criado à mão na UI.
3. **Tracing:** Micrometer Tracing (Brave) exportando para **Zipkin**, amostragem 100 % em dev. Observação ligada no `KafkaTemplate` e nos listeners, para o contexto W3C (`traceparent`) atravessar o Kafka nos headers.
4. **Logs:** logging estruturado nativo do Spring Boot (`logging.structured.format.console=ecs`), com `correlationId`, `eventId` e `eventType` no MDC e `traceId`/`spanId` automáticos. Sem agregador no MVP: `docker logs` + `jq`.
5. **Correlação:** `correlationId` é de negócio (vai no envelope e sobrevive à outbox e a reprocessamentos); `traceId` é técnico. Os dois aparecem no log, e é possível ir de um ao outro.

## Alternativas consideradas

- **OpenTelemetry Collector + Jaeger/Tempo:** mais completo, mas são mais dois containers e uma configuração a mais para o grupo aprender. Zipkin é um container só e o Spring Boot exporta para ele sem código. Fica como evolução.
- **Loki + Promtail para logs:** cortado pelo plano de corte (Fase 8). O formato ECS já é compatível com Loki/Elastic se entrar depois.
- **Dashboards criados na UI:** somem com `docker compose down -v` e não passam por revisão. Descartado.

## Consequências

- Cada dono instrumenta o próprio serviço; D revisa o padrão. Uma métrica nova entra no JSON do dashboard no mesmo PR.
- **Outbox quebra o trace:** o publicador `@Scheduled` roda fora da requisição. Sem gravar o `traceparent` na linha da outbox e reabrir o contexto ao publicar, o Zipkin mostra a venda em dois traces (HTTP e Kafka), ligados pelo `correlationId`. Isso é aceitável na demo e está documentado. A correção é opcional (coluna `traceparent` na `outbox_evento`).
- O lag do consumidor (`kafka_consumer_fetch_manager_records_lag_max`) é a métrica que explica a demo de tolerância a falhas: sobe com o Inventário fora e volta a zero quando ele sobe.
- O custo em memória (Prometheus + Grafana + Zipkin) é de ~600 MB. Se apertar, Zipkin é o primeiro a sair do Compose, e os logs com `correlationId` continuam ligando a cadeia.
