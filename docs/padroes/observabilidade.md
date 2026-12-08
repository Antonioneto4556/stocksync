# Padrão de observabilidade (dono: D)

> Cada dono instrumenta o próprio serviço; D define o padrão, provisiona Prometheus/Grafana/Zipkin e revisa. Complementa o [padrão de resiliência Kafka](resiliencia-kafka.md) de B.

## 1. O que todo serviço expõe

| Item | Como | Verificação |
|---|---|---|
| Health com probes | `management.endpoint.health.probes.enabled=true` | `GET /actuator/health/liveness` e `/readiness` → `UP` |
| Métricas Prometheus | `micrometer-registry-prometheus` + `management.endpoints.web.exposure.include=health,info,prometheus,metrics` | `GET /actuator/prometheus` |
| Tag `application` | `management.metrics.tags.application=${spring.application.name}` | toda série tem `application="<servico>"` |
| Histograma HTTP | `management.metrics.distribution.percentiles-histogram.http.server.requests=true` | existe `http_server_requests_seconds_bucket` |
| Tracing | `spring-boot-starter-zipkin`, amostragem `1.0` em dev | trace aparece em http://localhost:9411 |
| Tracing no Kafka | `spring.kafka.template.observation-enabled=true` e `spring.kafka.listener.observation-enabled=true` | o span do consumidor é filho do span do produtor |
| Logs JSON | `logging.structured.format.console=ecs` (via variável; vazio no perfil local) | `docker logs stocksync-<servico>` mostra uma linha JSON por evento |

No Compose, o endpoint do Zipkin é passado como `MANAGEMENT_TRACING_EXPORT_ZIPKIN_ENDPOINT=http://zipkin:9411/api/v2/spans` para os três serviços. Isso vale mesmo para quem lê `ZIPKIN_ENDPOINT` no `application.yml`.

## 2. MDC e logs

Chaves fixas do MDC (iguais nos três serviços, para o mesmo filtro funcionar no `docker logs | jq` e num futuro Loki):

| Chave | Quando preencher | Origem |
|---|---|---|
| `correlationId` | requisição HTTP e todo listener | header `X-Correlation-Id` (ou novo UUID) / campo do envelope |
| `eventId` | listener e publicador da outbox | envelope |
| `eventType` | listener | envelope |
| `traceId` / `spanId` | automático | Micrometer Tracing |

Regras:

1. **Sempre limpar o MDC** em `finally` (o listener reutiliza a thread).
2. O `correlationId` recebido é **copiado** para o envelope de todo evento publicado em consequência dele (ver `docs/eventos.md` §1).
3. **Recomendado:** as mensagens que a demo procura têm texto fixo e em português (ajustar nos serviços que ainda usam outro texto):
   - duplicata: `Evento duplicado, ignorando` (`INFO`);
   - DLT: `Enviando para DLT` com `topico` e a exceção (`ERROR`);
   - transição de status: `Venda <id> PENDENTE -> CONFIRMADA` (`INFO`).
4. Nada de payload inteiro em `INFO` (pode crescer e vazar dados); use `DEBUG`.

Filtrar uma venda nos logs:

```bash
docker logs stocksync-inventario 2>&1 | grep '"correlationId":"<uuid>"'
docker compose -f infra/docker-compose.yml logs --no-log-prefix vendas inventario | jq -c 'select(.correlationId=="<uuid>") | {servico: .["service.name"], msg: .message}'
```

## 3. Métricas customizadas

Nome com prefixo `stocksync.` e pontos (o Micrometer converte para `_` e acrescenta `_total`, `_seconds` etc.). Tags com cardinalidade baixa: nunca `vendaId`, `eventId` ou `correlationId`.

| Métrica | Tipo | Tags | Serviço | Painel |
|---|---|---|---|---|
| `stocksync.vendas.registradas` | counter | — | vendas | Negócio |
| `stocksync.vendas.finalizadas` | counter | `status` | vendas | Negócio |
| `stocksync.vendas.valor` | summary (BRL) | — | vendas | Negócio |
| `stocksync.estoque.baixo` | counter | `lojaId` | inventario | Negócio |
| `stocksync.estoque.itens_abaixo_minimo` | gauge | — | inventario | Negócio |
| `stocksync.eventos.processados` | counter | `tipo`, `resultado` (`ok`/`duplicado`/`erro`) | todos | Eventos |
| `stocksync.eventos.dlt` | counter | `topico` | todos | Eventos |
| `stocksync.eventos.processamento` | timer | `tipo` | todos | Eventos |
| `stocksync.outbox.pendentes` | gauge | — | todos com outbox | Eventos |
| `stocksync.reposicao.pedidos` *(proposta para C)* | counter | `status` | reposicao | Negócio |
| `stocksync.reposicao.abertos` *(proposta para C)* | gauge | — | reposicao | Negócio |

Métricas do Kafka client (já vêm do Spring Kafka): `kafka_consumer_fetch_manager_records_lag_max`, `kafka_consumer_fetch_manager_records_consumed_total`, `kafka_producer_record_send_total`.

## 4. Dashboards provisionados

Arquivos em `infra/grafana/dashboards/`, carregados por `infra/grafana/provisioning/dashboards/stocksync.yml` na pasta **StockSync**:

| Dashboard | Arquivo | Para quê |
|---|---|---|
| StockSync — Negócio (home) | `negocio.json` | vendas por status, valor, vendas aguardando o Inventário, estoque baixo, reposições |
| StockSync — Eventos e Kafka | `eventos.json` | processados por tipo/resultado, DLT, outbox, duplicatas, lag, throughput |
| StockSync — JVM e HTTP | `jvm-http.json` | alvos UP, req/s, p95 por endpoint, 5xx, Hikari, heap, CPU, GC |
| StockSync — Inventário | `inventario.json` | visão detalhada do Inventário (pessoa A) |

Datasources: `Prometheus` (uid `prometheus`) e `Zipkin` (uid `zipkin`), em `infra/grafana/provisioning/datasources/prometheus.yml`. Para editar um dashboard, ajuste no Grafana, exporte o JSON (**Share → Export → Save to file**, sem "externally") e substitua o arquivo mantendo o `uid`.

## 5. Aceite (M5)

- [ ] http://localhost:9090/targets mostra `inventario`, `vendas` e `reposicao` **UP**.
- [ ] Os 3 dashboards abrem sem painel "No data" depois de uma venda confirmada, uma rejeitada e um pedido de reposição.
- [ ] No Zipkin, buscar por `serviceName=vendas` e abrir o trace de um `POST /api/vendas`: aparecem spans de `vendas` → `inventario` (consumo de `venda-realizada`) → `vendas` (consumo de `estoque-debitado`) e, se houve estoque baixo, `reposicao`.
- [ ] `docker logs stocksync-inventario` mostra JSON com `correlationId`, `eventId`, `traceId`.
- [ ] Publicar JSON inválido em `vendas.venda-realizada` faz o painel "Mensagens enviadas ao DLT" subir.

> **Por que o trace pode "quebrar" entre serviços:** a outbox publica numa thread do `@Scheduled`, fora da requisição original. Para manter um único trace, o publicador precisa reabrir o contexto a partir do `traceparent` gravado com o evento, ou o trace aparece em dois pedaços ligados pelo mesmo `correlationId`. Ver [ADR-008](../adr/ADR-008-observabilidade-e-tracing.md).
