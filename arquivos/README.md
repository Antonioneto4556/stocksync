# StockSync

Sistema distribuído de controle de estoque e vendas, construído como projeto da AV3.
O fluxo principal é uma saga coreografada por eventos Kafka:

```text
Venda criada (PENDENTE)
        │  vendas.venda-realizada
        ▼
Inventário tenta debitar todos os itens em uma transação
        │
        ├── inventario.estoque-debitado ──────► Venda CONFIRMADA
        │
        ├── inventario.estoque-insuficiente ──► Venda REJEITADA
        │
        └── inventario.estoque-baixo
                    │
                    ▼
        Reposição cria no máximo um pedido aberto
                    │  reposicao.reposicao-solicitada
                    ▼
        Inventário registra o pedido no item de estoque
                    │  reposicao.reposicao-concluida
                    ▼
        Inventário repõe a quantidade e reavalia o estoque baixo
```

## Estrutura do repositório

| Caminho | Conteúdo | Dono |
|---|---|---|
| `inventario/` | Serviço de inventário (Spring Boot) | A |
| `vendas/` | Serviço de vendas (Spring Boot) | B |
| `reposicao/` | Serviço de reposição (Spring Boot) | C |
| `frontend/` | React + Vite; nginx em container | D (shell, Painel, Nova venda) + donos das telas |
| `infra/` | Docker Compose, Prometheus, Grafana, Zipkin e K8s | D / C |
| `docs/` | Contrato de eventos, arquitetura e ADRs | D com A/B/C |

## Estado atual

| Parte | Dono | Estado |
|---|---|---|
| `inventario` — CRUD com edição e desativação, saga de venda, reposição, idempotência, outbox, DLT, métricas, tracing | A | ✅ pronto, 127 testes ([README](inventario/README.md)) |
| `vendas` — POST 202 com `Idempotency-Key`, saga, outbox, DLT, métricas | B | ✅ ([README](vendas/README.md)) |
| `reposicao` — pedido único, conclusão, outbox, DLT | C | ⚠️ serviço pronto; falta observabilidade e config por variável ([revisão](docs/revisao-d.md#5-reposicao-configuração-fixa-e-observabilidade-ausente)) |
| Contrato de eventos v1 | A + D | ✅ congelado e revisado por D em [`docs/eventos.md`](docs/eventos.md) |
| Compose completo (Kafka KRaft, Kafka UI, 3 Postgres, 3 serviços, frontend, Prometheus, Grafana, Zipkin) | D | ✅ `infra/docker-compose.yml`, profile `app` |
| Observabilidade: 3 alvos no Prometheus, 4 dashboards provisionados, Zipkin, logs ECS | D | ✅ [padrão](docs/padroes/observabilidade.md) |
| Frontend: shell, Painel, Nova venda, nginx + Dockerfile | D | ✅ em [`frontend/`](frontend/) |
| Telas Estoque e Cadastros | A | ✅ |
| Tela Vendas | B | ⚠️ funcionando; ajustar ao design system |
| Tela Reposições | C | ⬜ |
| Kubernetes | C (+ D) | ⬜ |
| Arquitetura (C4, sequências, implantação), ADRs | A + D | ✅ [`docs/arquitetura.md`](docs/arquitetura.md), [`docs/adr/`](docs/adr/) |

## Subir tudo (demo completa)

Requisitos: Docker Desktop com **pelo menos 6 GB** de memória (8 GB recomendados) e Docker Compose v2. Para desenvolver também: JDK 25 e Node 22 LTS.

```bash
git clone <url-do-repositorio> stocksync
cd stocksync/infra
cp .env.example .env
docker compose --profile app up -d --build   # primeira vez: ~5–8 min (build das 4 imagens)
docker compose ps                            # aguarde todos "healthy"
```

| Serviço | URL / porta | Credenciais / observação |
|---|---|---|
| **Frontend** | http://localhost:3000 | Painel, Nova venda, Vendas, Estoque, Reposições, Cadastros |
| Inventário | http://localhost:8081/swagger-ui.html | `/actuator/health`, `/actuator/prometheus` |
| Vendas | http://localhost:8082/swagger-ui.html | `POST` exige header `Idempotency-Key` (UUID) |
| Reposição | http://localhost:8083/actuator/health | `GET/POST /api/reposicoes` |
| Kafka UI | http://localhost:8090 | tópicos, mensagens, consumer groups e lag |
| Grafana | http://localhost:3001 | `admin` / `admin`; pasta **StockSync** (Negócio é a home) |
| Prometheus | http://localhost:9090/targets | 3 alvos `UP` |
| Zipkin | http://localhost:9411 | traces |
| Kafka (host) | `localhost:9094` | interno: `kafka:9092` |
| Postgres | `localhost:5433` / `5434` / `5435` | inventario / vendas / reposicao; `stocksync` / `stocksync` |

Todas as portas ficam presas a `127.0.0.1`. Para mudar uma porta, edite `infra/.env`.

Só a infraestrutura (para rodar os serviços na IDE):

```bash
cd infra
docker compose up -d     # Kafka, Kafka UI, 3 Postgres, Prometheus, Grafana, Zipkin
```

Parar e limpar:

```bash
docker compose --profile app down        # mantém dados
docker compose --profile app down -v     # apaga bancos, tópicos e dashboards editados
```

## Roteiro de teste (5 min)

1. **Painel** (http://localhost:3000): os cinco cartões têm número; nenhum diz "Serviço indisponível".
2. **Nova venda** → loja, um produto com estoque folgado, quantidade 1 → **Registrar venda**. A tela mostra `Pendente` e, em 1–2 s, `Confirmada`.
3. **Nova venda** com quantidade maior que o "Disponível" → `Rejeitada` com o motivo; em **Estoque**, a quantidade não mudou.
4. Em **Estoque**, escolha um item perto do mínimo e venda até ele ficar `≤` mínimo. O selo vira "Reposição #N a caminho" e o pedido aparece em `GET http://localhost:8083/api/reposicoes`.
5. Conclua o pedido (tela Reposições ou `curl -X POST http://localhost:8083/api/reposicoes/<id>/concluir`). Em até 3 s o estoque volta e o selo fica "OK".
6. **Kafka UI** → Topics: as mensagens de `vendas.venda-realizada`, `inventario.estoque-debitado`, `inventario.estoque-insuficiente`, `inventario.estoque-baixo` e `reposicao.*`, todos com 3 partições.
7. **Grafana** → StockSync — Negócio: vendas confirmadas e rejeitadas; Eventos e Kafka: eventos processados por tipo.
8. **Zipkin** → serviceName `vendas` → abra um `post /api/vendas`.
9. Tolerância a falhas: `docker compose stop inventario`, faça uma venda (fica `Pendente`; o Painel avisa que o Inventário não responde), `docker compose start inventario`; a venda confirma sozinha.

Roteiro completo da apresentação, comandos de idempotência/DLT e plano B: [`docs/roteiro-demo.md`](docs/roteiro-demo.md).

## Rodar o inventário localmente

Com os Postgres e o Kafka de `infra/` no ar:

```bash
cd inventario
./gradlew bootRun
```

O serviço usa, por padrão:

| Variável | Valor local |
|---|---|
| `SERVER_PORT` | `8081` |
| `DB_URL` | `jdbc:postgresql://localhost:5433/inventario` |
| `DB_USER` | `stocksync` |
| `DB_PASSWORD` | `stocksync` |
| `KAFKA_BOOTSTRAP_SERVERS` | `localhost:9094` |

## Testes

```bash
cd inventario
./gradlew test
```

Os testes de integração usam Testcontainers com `postgres:17-alpine`; o Docker precisa estar rodando.

## Frontend

```bash
cd frontend
npm install
npm run dev   # http://localhost:5173, proxy /api/inventario → 8081, /api/vendas → 8082, /api/reposicao → 8083
```

Em container, o nginx faz o mesmo proxy (`frontend/nginx/default.conf.template`). Detalhes em [`frontend/README.md`](frontend/README.md).

## Documentação

| Documento | Conteúdo |
|---|---|
| [`docs/eventos.md`](docs/eventos.md) | contrato de eventos v1 |
| [`docs/arquitetura.md`](docs/arquitetura.md) | C4, sequências, modelo de dados, máquinas de estado, implantação |
| [`docs/padroes/`](docs/padroes/) | resiliência Kafka (B) e observabilidade (D) |
| [`docs/adr/`](docs/adr/) | decisões de arquitetura |
| [`docs/roteiro-demo.md`](docs/roteiro-demo.md) | roteiro da apresentação e dos ensaios |
| [`docs/revisao-d.md`](docs/revisao-d.md) | revisão cruzada de infra, observabilidade e frontend |

## Contrato de eventos

Contrato v1 em [`docs/eventos.md`](docs/eventos.md). Cada serviço declara seus próprios `record`s de evento; não há módulo `common`.

## Convenções

- Commits: Conventional Commits com escopo do serviço (`feat(inventario): ...`, `chore(infra): ...`, `docs: ...`).
- Trabalho em `feature/<descricao>`; `main` recebe apenas PR com CI verde e revisão.
- Schema somente via Flyway; nenhuma alteração manual no banco.
- Nomes de portas, tópicos e `group-id` estão documentados em `docs/eventos.md` e no README de cada serviço.
