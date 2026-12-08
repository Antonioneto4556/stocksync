# Revisão cruzada de D: infraestrutura, observabilidade, frontend e docs

> Data: 2026-12-04 · base: `main` em `bffe005` (após o merge de Vendas + CI).
> Pela matriz de revisão (seção 5 da divisão de trabalho), D revisa o que é transversal. Cada item tem o dono que corrige. O que D já resolveu do lado de infra está marcado como **contornado no Compose**: funciona, mas o ideal é corrigir na origem.

## Resumo

| # | Área | Severidade | Dono | Situação |
|---|---|---|---|---|
| 1 | `vendas` escuta só em `127.0.0.1` | **bloqueia container** | B | contornado no Compose |
| 2 | `vendas` com propriedade do Zipkin possivelmente antiga | média | B | contornado no Compose |
| 3 | Defaults do banco de `vendas` diferentes do Compose | média | B | aberto |
| 4 | `reposicao` sem Dockerfile | **bloqueia Compose** | C | Dockerfile de apoio criado por D |
| 5 | `reposicao` com configuração fixa e sem observabilidade | alta | C | contornado no Compose (parcial) |
| 6 | `reposicao` devolve a entidade JPA na API | baixa | C | aberto |
| 7 | Tela Vendas fora do design system | média | B | aberto |
| 8 | Tela Reposições ainda não existe | alta (M3) | C | aberto |
| 9 | ADR-001/002 numerados duas vezes | baixa | A + B | aberto |
| 10 | Dois workflows de CI para o Inventário | baixa | B | aberto |
| 11 | Kafka UI com imagem arquivada | baixa | D | aberto |
| 12 | Manifests K8s inexistentes | alta (M5) | C, com apoio de D | aberto |
| 13 | Contrato de eventos | — | A/B/C | **aprovado por D** |
| 14 | Dashboard `inventario.json` | — | A | **aprovado por D** |

## Detalhes

### 1. `vendas`: `server.address: 127.0.0.1`

`vendas/src/main/resources/application.yml` fixa `server.address: 127.0.0.1`. Dentro do container, o serviço não aceita conexão do Prometheus nem do nginx (só do próprio container), então o scrape fica DOWN e o frontend recebe 502.

- **Contorno:** o Compose passa `SERVER_ADDRESS=0.0.0.0`.
- **Correção sugerida (B):** `address: ${SERVER_ADDRESS:127.0.0.1}` ou mover a restrição para o perfil `local`. Sem isso, o Deployment do K8s também precisa da variável.

### 2. `vendas`: endpoint do Zipkin

`vendas` usa `management.zipkin.tracing.endpoint`; o Inventário (Spring Boot 4) usa `management.tracing.export.zipkin.endpoint`. Se o nome antigo não for mais lido, o padrão `http://localhost:9411` é usado e os spans de Vendas não chegam ao Zipkin dentro do container.

- **Contorno:** o Compose passa `MANAGEMENT_TRACING_EXPORT_ZIPKIN_ENDPOINT` para os três serviços.
- **Verificar (B):** `GET /actuator/configprops` e procurar `zipkin`; alinhar o `application.yml` com o do Inventário.

### 3. `vendas`: defaults do datasource

O default é `jdbc:postgresql://localhost:5434/vendas_db` com usuário `vendas`/`vendas`, mas o `postgres-vendas` do Compose cria o banco `vendas` com `stocksync`/`stocksync` (`infra/.env.example`). Quem roda `./gradlew bootRun` sem variáveis recebe erro de autenticação.

- **Escolher um dos dois (B + D):** (a) mudar os defaults de `vendas` para `vendas`/`stocksync`, igual ao Inventário; ou (b) dar a cada Postgres usuário e senha próprios no `.env.example` (`POSTGRES_VENDAS_USER` etc.), como pede o checklist em `revisao-compose.md`. D recomenda (b) na Semana 6, porque reforça o Database per Service. Enquanto isso, o Compose (profile `app`) já injeta as credenciais corretas.

### 4. `reposicao`: sem Dockerfile

Sem imagem, a Reposição não entra no profile `app`, o Prometheus fica com um alvo DOWN e a demo pela interface para no pedido de reposição.

- **Feito por D (apoio, Semana 1 do backlog):** `reposicao/Dockerfile` e `reposicao/.dockerignore`, no mesmo padrão do Inventário (multi-stage, JRE alpine, usuário sem root, healthcheck). **C revisa e assume.**

### 5. `reposicao`: configuração fixa e observabilidade ausente

`application.properties` não usa variáveis, não define porta (sobe em 8080), não expõe `/actuator/prometheus`, não tem a tag `application`, não liga a observação do Kafka, não usa log estruturado e mantém `spring.jpa.show-sql=true`. Também não há MDC nem métricas `stocksync.*`.

- **Contorno no Compose:** `SERVER_PORT=8083`, `SPRING_DATASOURCE_*`, `SPRING_KAFKA_BOOTSTRAP_SERVERS`, `MANAGEMENT_ENDPOINTS_WEB_EXPOSURE_INCLUDE`, `MANAGEMENT_METRICS_TAGS_APPLICATION`, `SPRING_KAFKA_*_OBSERVATION_ENABLED`, `LOGGING_STRUCTURED_FORMAT_CONSOLE=ecs` e `SPRING_JPA_SHOW_SQL=false`.
- **Correção (C, Semana 5):** levar essas chaves para o `application.properties` com `${VAR:default}` (o K8s vai precisar delas), seguir [`padroes/observabilidade.md`](padroes/observabilidade.md) §2–3 e publicar `stocksync.eventos.processados`, `stocksync.eventos.dlt`, `stocksync.outbox.pendentes` e as propostas `stocksync.reposicao.pedidos`/`abertos`. Hoje o dashboard **Negócio** conta reposições concluídas pelas chamadas HTTP de `/concluir`, como paliativo.

### 6. `reposicao`: entidade JPA na resposta

`PedidoReposicaoController` devolve `PedidoReposicao` direto, sem paginação e com o campo `versao` exposto. Funciona para o Painel (que lê `status`), mas qualquer mudança na entidade muda a API. **Sugestão (C):** DTO `PedidoReposicaoResponse` e `PaginaResponse` como no Inventário, antes do congelamento das APIs (fim da Semana 4). O módulo `frontend/src/api/reposicaoApi.js` já isola a tela dessa mudança.

### 7. Tela Vendas fora do design system

`frontend/src/pages/VendasPage.jsx` usa estilos inline e cores literais (`#FEF3C7`, `#10B981`...), selos em caixa alta e `fetch` próprio sem o tempo-limite e as mensagens de `api/http.js`. O `DESIGN.md` pede as variáveis de `styles.css` e "PENDENTE âmbar, CONFIRMADA verde, REJEITADA vermelho" com texto.

- **D já disponibilizou:** `components/StatusVenda.jsx` (selo padronizado), `components/Atualizacao.jsx` (indicador de polling + "Pausar atualização"), `api/formato.js` (moeda/data) e `api/paginas.js` (aceita `Page` direto ou via DTO).
- **B ajusta:** trocar `StatusBadge` por `StatusVenda`, remover os `style={{…}}` em favor de `.cabecalho`, `.filtros`, `table`, e oferecer "Pausar atualização". A rota `/vendas` já aponta para a tela de B.

### 8. Tela Reposições

Continua como `EmConstrucao` em `/reposicoes`. É parte do aceite de M3 (C, Semana 3). Use `api/reposicaoApi.js` (`listar`, `buscar`, `concluir`) e `useEnvio` para o botão **Confirmar recebimento**. O Painel já linka para ela.

### 9. Numeração de ADRs

Existem `ADR-001-database-per-service` (A) e `ADR-001-contratos-json-sem-type-headers` (B), além de dois ADR-002. **Proposta:** A fica com 001/002; B renumera para 003/004; C usa 005/006; D já usa 007/008. Atualizar links em `docs/arquitetura.md` e nos READMEs.

### 10. CI do Inventário duplicado

`.github/workflows/inventario-ci.yml` (antigo) e `.github/workflows/ci-inventario.yml` (template de B) disparam para os mesmos caminhos. **B** remove o antigo depois de confirmar que o novo cobre Sonar e cobertura.

### 11. Kafka UI

`provectuslabs/kafka-ui:v0.7.2` funciona, mas o projeto foi arquivado; o checklist de B cita o fork mantido `kafbat/kafka-ui`. **D** troca depois de validar a tag numa máquina limpa (mesmas variáveis `KAFKA_CLUSTERS_0_*`).

### 12. Kubernetes

Ainda não há `infra/k8s/`. Para M5, D entrega a C: Deployment/Service do frontend (a imagem já lê `INVENTARIO_URL`, `VENDAS_URL` e `REPOSICAO_URL` e descobre o DNS do cluster sozinha), ConfigMaps do Prometheus (`prometheus.yml` trocando os alvos por `<svc>.stocksync.svc:porta`) e do Grafana (os mesmos arquivos de `infra/grafana/`).

### 13. Contrato de eventos — aprovado

Conferi `docs/eventos.md` §3 contra os `record`s:

- `VendaRealizadaPayload`, `EstoqueDebitadoPayload` e `EstoqueInsuficientePayload` de Vendas: campos e tipos iguais (incluindo `quantidadeSolicitada` como `Long`);
- `EstoqueBaixoPayload`, `ReposicaoSolicitadaEvent` e `ReposicaoConcluidaEvent` da Reposição: campos iguais; instantes como `Instant`.

Sem divergência. D aprova o v1 congelado.

### 14. Dashboard do Inventário — aprovado

`infra/grafana/dashboards/inventario.json` usa o datasource `prometheus`, filtra por `application="inventario"` e cobre estoque baixo, outbox, DLT, latência p95 e lag. Mantido junto dos três dashboards gerais de D.

## Checklist de `docs/revisao-compose.md` (B) — estado após o PR de D

- [x] Kafka KRaft, dois listeners, `auto.create.topics.enable=false`, healthcheck + `depends_on: service_healthy`.
- [ ] Kafka UI `kafbat` (item 11).
- [x] Três Postgres separados, volume nomeado e `pg_isready`.
- [ ] Usuário/senha próprios por banco (item 3).
- [x] `vendas` no profile `app` com `build`, `depends_on`, datasource, Kafka, Zipkin, porta 8082, healthcheck e limite de memória.
- [x] Prometheus com os três alvos (um job por serviço), Grafana provisionado e Zipkin em 9411.
