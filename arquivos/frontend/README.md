# Frontend — StockSync

Vite + React 19 + React Router 7. Em container, servido por nginx (sem root, porta 8080) com proxy para os três serviços.

| Rota | Tela | Dono |
|---|---|---|
| `/painel` (inicial) | Indicadores de vendas, estoque baixo e reposições; últimas vendas; links de observabilidade. Cada serviço é consultado em separado: se um cair, só os cartões dele mostram "Serviço indisponível" | D |
| `/nova-venda` | Monta a venda com loja, itens e preço (lido do Inventário), mostra o disponível, envia com `Idempotency-Key` e acompanha o status a cada 1 s até `Confirmada`/`Rejeitada` | D |
| `/vendas` | Lista com filtro e paginação | B |
| `/estoque` | Estoque por loja, abaixo do mínimo, ajuste, limites, histórico | A |
| `/reposicoes` | Pedidos e "Confirmar recebimento" (a fazer) | C |
| `/cadastros` | Lojas, produtos e níveis de estoque | A |

## Estrutura

- `src/api/` — um módulo por serviço (`inventarioApi`, `vendasApi`, `reposicaoApi`) e utilitários comuns: `http.js` (timeout de 8 s e mensagens em português), `usePolling`, `useEnvio`, `formato.js`, `paginas.js`, `idempotencia.js`.
- `src/components/` — `Dialogo`, `Mensagem`, `StatusVenda` (selo de status de venda) e `Atualizacao` (indicador de polling + "Pausar atualização").
- `src/styles.css` — tokens e componentes do [`DESIGN.md`](../DESIGN.md). Use as variáveis, não cores literais.

## Rodar

```bash
npm install
npm run dev     # http://localhost:5173
npm run build
```

O proxy do Vite e o do nginx usam as mesmas regras:

| Prefixo | Destino |
|---|---|
| `/api/inventario/...` | `inventario:8081/api/...` |
| `/api/vendas...` | `vendas:8082/api/vendas...` (caminho completo) |
| `/api/reposicao/...` | `reposicao:8083/api/...` |

## Container

```bash
docker build -t stocksync/frontend:local .
docker run --rm -p 3000:8080   -e INVENTARIO_URL=http://host.docker.internal:8081   -e VENDAS_URL=http://host.docker.internal:8082   -e REPOSICAO_URL=http://host.docker.internal:8083   stocksync/frontend:local
```

`nginx/default.conf.template` recebe as URLs por variável e descobre o DNS do ambiente (`NGINX_ENTRYPOINT_LOCAL_RESOLVERS`), então a mesma imagem serve no Compose e no Kubernetes. O nginx sobe mesmo com um backend fora: aquela rota responde 502 até o serviço voltar. Health check: `GET /healthz`.

Os links de observabilidade do Painel podem ser trocados no build com `VITE_GRAFANA_URL`, `VITE_ZIPKIN_URL`, `VITE_KAFKA_UI_URL` e `VITE_PROMETHEUS_URL`.
