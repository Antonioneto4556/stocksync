# Arquitetura — StockSync

> Seções 1–4 (contêineres, Inventário, modelo de dados e máquinas de estado): pessoa A. Seções 5–8 (contexto C4, sequências ponta a ponta, implantação e observabilidade): pessoa D, revisadas por B e C.

## 1. Visão de contêineres

```mermaid
flowchart LR
  ui[Frontend React<br/>nginx :3000] -->|REST /api/inventario| inv
  ui -->|REST /api/vendas| ven
  ui -->|REST /api/reposicao| rep

  subgraph Kafka [Kafka KRaft]
    t1[(vendas.venda-realizada)]
    t2[(inventario.estoque-debitado)]
    t3[(inventario.estoque-insuficiente)]
    t4[(inventario.estoque-baixo)]
    t5[(reposicao.reposicao-solicitada)]
    t6[(reposicao.reposicao-concluida)]
  end

  ven[vendas :8082] --> t1 --> inv[inventario :8081]
  inv --> t2 --> ven
  inv --> t3 --> ven
  inv --> t4 --> rep[reposicao :8083]
  rep --> t5 --> inv
  rep --> t6 --> inv

  inv --- dbi[(Postgres inventario)]
  ven --- dbv[(Postgres vendas)]
  rep --- dbr[(Postgres reposicao)]
```

- **Responsabilidade única:** o Inventário é o único serviço que altera quantidades; Vendas acompanha o status da venda; Reposição controla pedidos.
- **Sem chamada síncrona entre serviços:** toda colaboração é por evento. Por isso não há circuit breaker (não há chamada para proteger).
- **Database per Service:** cada serviço tem o próprio Postgres; ids de outro serviço (`vendaId`, `pedidoReposicaoId`) são só valores, sem FK ([ADR-001](adr/ADR-001-database-per-service.md)).
- **Saga coreografada:** não há orquestrador; cada serviço reage aos eventos do outro ([ADR-002](adr/ADR-002-saga-coreografada-e-chave-de-particao.md)).

## 2. Dentro do Inventário

```text
com.stocksync.inventario
├── api/                 controllers REST, DTOs, ProblemDetail
├── domain/              entidades JPA e regras puras (Estoque, AvaliadorDebito)
├── service/             casos de uso transacionais (VendaProcessor, ReposicaoProcessor,
│                        EstoqueService, AlertaEstoqueBaixo, IdempotenciaService)
├── repository/          Spring Data JPA
├── messaging/
│   ├── events/          records do envelope e dos payloads (sem módulo common)
│   ├── consumer/        @KafkaListener: lê JSON, valida envelope, MDC, delega
│   └── producer/        OutboxService (grava) + OutboxPublicador (@Scheduled, envia)
├── config/              tópicos, DefaultErrorHandler + DLT, OpenAPI
└── observability/       métricas de negócio, correlationId, contexto de tracing
```

### 2.1 Caminho de uma `VendaRealizada`

```mermaid
sequenceDiagram
  participant K as Kafka
  participant L as VendaRealizadaListener
  participant P as VendaProcessor (@Transactional)
  participant DB as Postgres inventario
  participant O as OutboxPublicador

  K->>L: vendas.venda-realizada (key lojaId)
  L->>L: JSON → Evento<VendaRealizadaPayload>, valida, MDC
  L->>P: processar(evento)
  P->>DB: eventId em evento_processado? (duplicado → fim)
  P->>DB: estoques da loja para os produtos
  P->>P: AvaliadorDebito.avaliar (soma linhas repetidas, tudo-ou-nada)
  alt todos os itens têm saldo
    P->>DB: debita, grava MovimentacaoEstoque VENDA
    P->>DB: marca reposicaoPendente + outbox EstoqueBaixo (se ≤ mínimo)
    P->>DB: outbox EstoqueDebitado
  else algum item falha
    P->>DB: outbox EstoqueInsuficiente (nada muda)
  end
  P->>DB: insere evento_processado — COMMIT único
  L-->>K: commit do offset
  O->>DB: SELECT … FOR UPDATE SKIP LOCKED (primeiro elegível por tópico e chave)
  O->>K: send(...).get() e marca PUBLICADO
```

Falhas transitórias (banco fora, conflito de `@Version`, PK duplicada em entrega concorrente) são retentadas com backoff 1 s/2 s/4 s; esgotadas, vão ao `.DLT` com o `stocksync.eventos.dlt` incrementado. Mensagem inválida (JSON quebrado, envelope incompleto, `eventType`/`eventVersion` inesperados, item sem quantidade) é não-retentável e vai direto ao `.DLT`, sem travar a partição.

### 2.2 Garantias

| Problema | Mecanismo no Inventário |
|---|---|
| Entrega duplicada (*at-least-once*) | `evento_processado` com PK em `event_id`, na mesma transação do débito |
| Dual write (banco commitou, Kafka fora) | Transactional outbox; após 10 falhas, a linha fica em `FALHOU` para inspeção |
| Duplicata gerada pela outbox | Consumidores idempotentes pelo `eventId` |
| Duas vendas simultâneas do mesmo item | Key `lojaId` → mesma partição; `@Version` no `Estoque` como segunda barreira |
| Várias réplicas publicando a outbox | Cada réplica trava a primeira linha elegível por tópico e chave com `FOR UPDATE SKIP LOCKED`. Uma linha anterior pendente, travada ou em falha impede a seleção das seguintes dessa chave |
| Poison pill | Não-retentável → `.DLT` |
| Trace quebrado pela outbox | `trace_headers` guarda o contexto W3C e o publicador abre o span como filho dele |

## 3. Modelo de dados (`inventario`)

```mermaid
erDiagram
  loja ||--o{ estoque : possui
  produto ||--o{ estoque : "é estocado em"
  estoque ||--o{ movimentacao_estoque : registra

  loja { bigint id PK; varchar nome; varchar tipo "LOJA|DEPOSITO"; varchar endereco; bool ativo; bigint versao "@Version" }
  produto { bigint id PK; varchar sku UK; varchar nome; numeric preco "12,2"; bool ativo; bigint versao "@Version" }
  estoque { bigint id PK; bigint loja_id FK; bigint produto_id FK; int quantidade ">= 0"; int estoque_minimo; int estoque_maximo "> minimo"; bool reposicao_pendente; bigint pedido_reposicao_id "externo"; bigint versao "@Version" }
  movimentacao_estoque { bigint id PK; bigint estoque_id FK; varchar tipo "VENDA|REPOSICAO|AJUSTE|..."; int quantidade_delta "<> 0"; int saldo_anterior; int saldo_posterior; uuid venda_id "externo"; bigint pedido_reposicao_id "externo"; uuid event_id }
  evento_processado { uuid event_id PK; varchar event_type; timestamptz processado_em }
  outbox_evento { bigint id PK; uuid event_id UK; varchar topico; varchar chave; text payload; varchar status "PENDENTE|PUBLICADO|FALHOU"; int tentativas; varchar trace_headers }
```

- `uk_estoque_loja_produto`: um nível de estoque por loja × produto.
- `ck_movimentacao_saldo`: `saldo_posterior = saldo_anterior + quantidade_delta` — o histórico é auditável.
- Migrations: `V1` schema, `V2` seed (3 lojas + 1 depósito, 10 produtos, itens já no mínimo), `V3` idempotência, outbox e `venda_id` UUID.
- `ddl-auto=validate`: o schema nasce só do Flyway.

## 4. Máquinas de estado

**Estoque — `reposicaoPendente`**

```mermaid
stateDiagram-v2
  [*] --> SemPendencia
  SemPendencia --> Pendente: quantidade ≤ mínimo\n(venda, ajuste, limites)\n→ publica EstoqueBaixo
  Pendente --> Pendente: nova venda abaixo do mínimo\n(sem novo alerta)
  Pendente --> Pendente: ReposicaoSolicitada\n(grava pedidoReposicaoId)
  Pendente --> SemPendencia: ReposicaoConcluida\n(soma, limpa pedido)
  SemPendencia --> Pendente: após reposição ainda ≤ mínimo\n→ novo EstoqueBaixo
```

**Loja e Produto** (Inventário): `ATIVO ⇄ INATIVO` por `PATCH /{id}/ativo`. Não há exclusão física. Inativo, recusa vendas (`LOJA_NAO_ENCONTRADA` / `PRODUTO_NAO_ENCONTRADO`), não dispara `EstoqueBaixo` e não aceita novo nível de estoque; o histórico permanece.

**Venda** (Vendas): `PENDENTE → CONFIRMADA` | `PENDENTE → REJEITADA`.

**PedidoReposicao** (Reposição): `SOLICITADO → CONCLUIDO` | `SOLICITADO → CANCELADO` (opcional).

**Outbox:** `PENDENTE → PUBLICADO` em caso de sucesso. Cada falha incrementa `tentativas` e guarda `ultimo_erro`. A décima muda o estado para `FALHOU`.

### Recuperar um evento da outbox

No banco do Inventário, localize o evento em falha e examine o erro de envio.

```sql
SELECT event_id, topico, chave, tentativas, ultimo_erro
FROM outbox_evento WHERE status = 'FALHOU' ORDER BY id;
```

Após corrigir a causa e confirmar a disponibilidade do broker e do tópico, abra o `psql` no mesmo banco. Informe o UUID obtido na consulta.

```sql
\prompt 'event_id: ' evento
SELECT reabrir_evento_outbox(:'evento'::uuid);
```

O retorno `true` confirma a volta para `PENDENTE` com dez novas tentativas. O próximo ciclo usa o mesmo tópico, chave, payload e `eventId`. Se uma tentativa anterior chegou ao Kafka sem confirmação, o consumidor pode receber uma duplicata e deve usar o `eventId` para identificá-la. O retorno `false` indica que o UUID não existe ou já saiu de `FALHOU`.

Confira o resultado no mesmo `psql`. A confirmação do Kafka leva o publicador a gravar `PUBLICADO` e `publicado_em`, limpar o erro e liberar o próximo ID daquela chave.

```sql
SELECT status, publicado_em, tentativas, ultimo_erro
FROM outbox_evento WHERE event_id = :'evento'::uuid;
```

## 5. Contexto (C4 nível 1)

```mermaid
flowchart TB
  operador([Operador da loja<br/>registra vendas, acompanha estoque])
  gestor([Gestor de reposição<br/>confirma recebimento])
  banca([Banca / equipe<br/>acompanha métricas e traces])

  subgraph StockSync [Sistema StockSync]
    direction LR
    ui[Frontend React + nginx]
    svc[Serviços inventario · vendas · reposicao<br/>+ Kafka + 3 Postgres]
    obs[Prometheus · Grafana · Zipkin · Kafka UI]
  end

  operador -->|HTTPS/HTTP| ui
  gestor -->|HTTP| ui
  ui -->|REST /api/*| svc
  svc -->|métricas, spans| obs
  banca -->|dashboards, traces, tópicos| obs
```

O StockSync não integra com sistemas externos no MVP: lojas, produtos e preços são cadastrados no próprio Inventário, e o "fornecedor" da reposição é simulado pelo botão **Confirmar recebimento**.

## 6. Sequências ponta a ponta

### 6.1 Venda confirmada com estoque baixo e reposição

```mermaid
sequenceDiagram
  autonumber
  actor Op as Operador
  participant UI as Frontend
  participant V as vendas
  participant K as Kafka
  participant I as inventario
  participant R as reposicao

  Op->>UI: Registrar venda
  UI->>V: POST /api/vendas (Idempotency-Key)
  V->>V: grava Venda PENDENTE + outbox (1 transação)
  V-->>UI: 202 Accepted {id, PENDENTE}
  loop a cada 1 s
    UI->>V: GET /api/vendas/{id}
  end
  V->>K: VendaRealizada (key lojaId) via outbox
  K->>I: VendaRealizada
  I->>I: debita todos os itens (tudo-ou-nada) + evento_processado + outbox
  I->>K: EstoqueDebitado (key vendaId)
  I->>K: EstoqueBaixo (key lojaId-produtoId), se quantidade ≤ mínimo e sem pendência
  K->>V: EstoqueDebitado
  V->>V: PENDENTE → CONFIRMADA
  UI->>V: GET /api/vendas/{id}
  V-->>UI: CONFIRMADA
  K->>R: EstoqueBaixo
  R->>R: cria PedidoReposicao SOLICITADO (único por loja+produto)
  R->>K: ReposicaoSolicitada
  K->>I: ReposicaoSolicitada → grava pedidoReposicaoId
  Op->>UI: Confirmar recebimento
  UI->>R: POST /api/reposicoes/{id}/concluir
  R->>K: ReposicaoConcluida
  K->>I: ReposicaoConcluida → soma quantidade, limpa pendência, reavalia
```

### 6.2 Venda rejeitada

```mermaid
sequenceDiagram
  autonumber
  participant UI as Frontend
  participant V as vendas
  participant K as Kafka
  participant I as inventario
  UI->>V: POST /api/vendas (quantidade > disponível)
  V-->>UI: 202 {PENDENTE}
  V->>K: VendaRealizada
  K->>I: VendaRealizada
  I->>I: avalia todos os itens; um falha → nada é debitado
  I->>K: EstoqueInsuficiente {motivo, itensComProblema}
  K->>V: EstoqueInsuficiente
  V->>V: PENDENTE → REJEITADA (motivoRejeicao)
  UI->>V: GET /api/vendas/{id}
  V-->>UI: REJEITADA + motivo
```

### 6.3 Inventário fora do ar

1. Vendas continua aceitando `POST` (202) e publicando `VendaRealizada`; as vendas ficam `PENDENTE`.
2. O lag do grupo `inventario` cresce (dashboard **Eventos e Kafka** → "Lag por serviço e tópico"; Kafka UI → Consumers).
3. O Inventário volta, retoma do último offset confirmado (`enable-auto-commit=false`, `ack-mode=record`) e processa em ordem por loja.
4. As vendas mudam para `CONFIRMADA`/`REJEITADA` sem ação manual; o Painel mostra "Vendas pendentes" voltando a zero.

Com o **Kafka** fora, Vendas grava a venda e o evento na outbox; o gauge `stocksync_outbox_pendentes` sobe e cai quando o broker volta.

## 7. Implantação local (Compose)

```mermaid
flowchart LR
  subgraph host [Host 127.0.0.1]
    b[Navegador]
  end
  subgraph rede [rede stocksync_default]
    fe[frontend nginx :8080]
    inv[inventario :8081]
    ven[vendas :8082]
    rep[reposicao :8083]
    k[kafka :9092]
    ui[kafka-ui :8080]
    pi[(postgres-inventario)]
    pv[(postgres-vendas)]
    pr[(postgres-reposicao)]
    pro[prometheus :9090]
    gra[grafana :3000]
    zip[zipkin :9411]
  end
  b -->|:3000| fe
  b -->|:8090| ui
  b -->|:3001| gra
  b -->|:9411| zip
  fe --> inv & ven & rep
  inv --- pi
  ven --- pv
  rep --- pr
  inv & ven & rep <--> k
  pro -->|scrape /actuator/prometheus| inv & ven & rep
  inv & ven & rep -->|spans| zip
  gra --> pro
  gra --> zip
```

| Profile | Containers | Quando usar |
|---|---|---|
| (padrão) | kafka, kafka-ui, 3 Postgres, zipkin, prometheus, grafana | serviços rodando na IDE |
| `app` | + inventario, vendas, reposicao, frontend | demo completa, máquina limpa |

Todas as portas são publicadas só em `127.0.0.1`. O nginx do frontend resolve os serviços por DNS a cada 10 s, então sobe mesmo com um backend fora e volta a encaminhar quando ele reinicia.

## 8. Observabilidade

Resumo do [ADR-008](adr/ADR-008-observabilidade-e-tracing.md) e do [padrão](padroes/observabilidade.md):

| Pergunta | Onde responder |
|---|---|
| Quantas vendas estão pendentes, confirmadas, rejeitadas? | Painel do frontend; Grafana **Negócio** |
| Alguma mensagem foi para o DLT? | Grafana **Eventos e Kafka** → "Mensagens no DLT"; Kafka UI → tópico `.DLT` |
| O consumidor está atrasado? | Grafana **Eventos e Kafka** → lag; Kafka UI → Consumers |
| Por onde passou esta venda? | Zipkin (trace do `POST /api/vendas`); logs filtrados por `correlationId` |
| O serviço está de pé? | Prometheus → Targets; Grafana **JVM e HTTP** → "Alvos UP"; `/actuator/health` |
