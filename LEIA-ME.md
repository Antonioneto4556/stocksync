# Entrega da Pessoa D — StockSync

Base: `main` em `bffe005`. Nada foi commitado.

## Como aplicar (escolha um)

**A) Patch (recomendado):** na raiz do repositório, numa branch nova:

    git switch -c feature/pessoa-d-plataforma
    git apply --index pessoa-d.patch
    git status

**B) Cópia:** copie o conteúdo de `arquivos/` por cima da raiz do repositório (mesmos caminhos).

Commits sugeridos (Conventional Commits):

- `chore(infra): compose completo com vendas, reposicao, frontend e observabilidade`
- `feat(infra): dashboards Negocio, Eventos/Kafka e JVM/HTTP provisionados`
- `feat(frontend): shell final, Painel e Nova venda`
- `chore(frontend): Dockerfile e nginx com proxy para os 3 servicos`
- `docs: padrao de observabilidade, ADR-007/008, C4 e sequencias, roteiro de demo, revisao cruzada`

## O que entra

Lista completa em `lista.txt`. Por área:

- **Infra:** `infra/docker-compose.yml` (vendas, reposicao e frontend no profile `app`; portas só em 127.0.0.1; volumes do Prometheus/Grafana); `prometheus.yml` (um job por serviço); datasource Zipkin no Grafana; `.env.example`.
- **Dashboards:** `negocio.json` (home), `eventos.json`, `jvm-http.json`.
- **Frontend:** `Painel.jsx`, `NovaVenda.jsx`, rotas no `App.jsx` (`/` → Painel, `/vendas` → tela de B, 404), `StatusVenda`, `Atualizacao`, `reposicaoApi`, utilitários, CSS, `Dockerfile`, `nginx/default.conf.template`.
- **Apoio à Reposição (C revisa):** `reposicao/Dockerfile` e `.dockerignore`.
- **Docs:** `docs/padroes/observabilidade.md`, `docs/adr/ADR-007-kafka-kraft.md`, `docs/adr/ADR-008-observabilidade-e-tracing.md`, `docs/arquitetura.md` (§5–8), `docs/revisao-d.md`, `docs/roteiro-demo.md`, README raiz, `docs/README.md`, `frontend/README.md`.

## Verificado

- `npm run build` do frontend: ok.
- `docker compose --profile app config`: ok.
- JSON dos dashboards: válido.

## Não verificado (Docker estava desligado na máquina de quem preparou)

- `docker compose --profile app up --build` de ponta a ponta, build das imagens e telas contra os serviços reais.
- Rode o "Roteiro de teste (5 min)" do README antes de abrir o PR.

## Pendências de outras pessoas

Ver `docs/revisao-d.md`. Os pontos críticos são: B (`server.address`, propriedade do Zipkin, defaults do banco), C (configuração e observabilidade da Reposição, tela Reposições, K8s) e a numeração dos ADRs.
