# Roteiro da demo e dos ensaios (organização: D)

> Sequência da seção 11 da divisão de trabalho. Tempo alvo: **20 min de demo + 10 min de perguntas**. Cada bloco diz quem fala, o que abrir e o que precisa aparecer na tela. Os cenários de falha detalhados são de C ([`cenarios-resiliencia-vendas.md`](cenarios-resiliencia-vendas.md) e o roteiro de C).

## 0. Preparação (30 min antes)

```bash
cd infra
cp -n .env.example .env
docker compose --profile app up -d --build
docker compose ps            # todos "healthy" (Kafka, 3 Postgres, 3 serviços, frontend)
```

Abas abertas, nesta ordem:

| Aba | URL |
|---|---|
| Frontend (Painel) | http://localhost:3000 |
| Kafka UI | http://localhost:8090 |
| Grafana — Negócio | http://localhost:3001/d/stocksync-negocio |
| Grafana — Eventos e Kafka | http://localhost:3001/d/stocksync-eventos |
| Zipkin | http://localhost:9411 |
| Terminal na pasta `infra/` | — |

Conferir antes de começar:

- [ ] http://localhost:9090/targets com `inventario`, `vendas` e `reposicao` **UP**.
- [ ] Seed do Inventário carregado (Estoque mostra lojas e itens; pelo menos um item a 1–2 unidades do mínimo).
- [ ] Nenhuma venda pendente no Painel (se houver, esperar ou recriar com `down -v`, ver §4).
- [ ] Projetor: zoom do navegador em 125 %.

## 1. Blocos

| # | Bloco | Quem | Min | Passos | Tem que aparecer |
|---|---|---|---|---|---|
| 1 | Arquitetura e contrato | A | 3 | `docs/arquitetura.md` §1 e §5; `docs/eventos.md` §2 | 3 serviços, 3 bancos, 6 tópicos, envelope com `eventId`/`correlationId` |
| 2 | Caminho feliz | A | 2 | Nova venda → loja + 1 item com estoque folgado → Registrar | `Pendente` → `Confirmada` sozinho; mensagem em `vendas.venda-realizada` e `inventario.estoque-debitado` no Kafka UI |
| 3 | Venda rejeitada | B | 2 | Nova venda com quantidade > disponível (a tela avisa) | `Rejeitada` + motivo `QUANTIDADE_INSUFICIENTE`; Estoque sem mudança |
| 4 | Reposição automática | C | 3 | Vender até o mínimo → Estoque mostra "Reposição #N a caminho" → Reposições → Confirmar recebimento | Exatamente 1 pedido; estoque restaurado; selo volta a "OK" |
| 5 | Tolerância a falhas | C | 3 | `docker compose stop inventario` → 2 vendas → Painel e lag → `docker compose start inventario` | Vendas pendentes, lag subindo no Grafana; depois confirmadas sem ação manual |
| 6 | Idempotência | B | 2 | Republicar uma `VendaRealizada` já processada (§2.1) | Log "duplicado, ignorando"; estoque não muda; contador de duplicatas sobe |
| 7 | DLT | B | 2 | Publicar JSON inválido (§2.2) | 3 tentativas (1 s, 2 s, 4 s) → mensagem em `vendas.venda-realizada.DLT`; painel de DLT sobe |
| 8 | Observabilidade | D | 2 | Grafana Negócio e Eventos; Zipkin → trace de `POST /api/vendas`; log JSON (§2.3) | Dashboards com dados; spans de 2+ serviços; `correlationId` igual nos logs dos serviços |
| 9 | Kubernetes | C | 3 | `kubectl get pods -n stocksync`; `kubectl scale deploy/inventario --replicas=3`; Kafka UI → Consumers | Pods `Running/Ready`; 3 membros no grupo `inventario`, 1 partição cada |
| 10 | Qualidade e fechamento | B + D | 1 | SonarCloud, Actions verdes, histórico de commits; D fecha com frontend e docs | Quality Gate verde; README e ADRs |

## 2. Comandos de apoio

### 2.1 Republicar um evento (idempotência)

No Kafka UI: **Topics → `vendas.venda-realizada` → Messages**, abrir a última mensagem, copiar o valor e usar **Produce Message** com a mesma key (`lojaId`) e o mesmo valor. Pelo terminal:

```bash
docker compose exec -T kafka /opt/kafka/bin/kafka-console-consumer.sh \
  --bootstrap-server localhost:9092 --topic vendas.venda-realizada \
  --from-beginning --max-messages 1 --property print.key=true --property key.separator='|' > /tmp/evento.txt
docker compose exec -T kafka /opt/kafka/bin/kafka-console-producer.sh \
  --bootstrap-server localhost:9092 --topic vendas.venda-realizada \
  --property parse.key=true --property key.separator='|' < /tmp/evento.txt
docker compose logs --since 30s inventario | grep -i duplicad
```

### 2.2 Mensagem malformada (DLT)

```bash
echo '1|{"isto nao e":"um envelope"' | docker compose exec -T kafka /opt/kafka/bin/kafka-console-producer.sh \
  --bootstrap-server localhost:9092 --topic vendas.venda-realizada \
  --property parse.key=true --property key.separator='|'
```

Depois: Kafka UI → `vendas.venda-realizada.DLT`; Grafana **Eventos e Kafka** → "Mensagens enviadas ao DLT por tópico".

### 2.3 Seguir uma venda pelos logs

```bash
docker compose logs --no-log-prefix vendas inventario reposicao \
  | grep '<correlationId>' | jq -c '{svc: .["service.name"], msg: .message, trace: .["trace.id"]}'
```

O `correlationId` aparece no envelope (Kafka UI) e na resposta do `POST` via header `X-Correlation-Id`.

## 3. Perguntas prováveis (quem responde primeiro)

As respostas de D:

- **"O que o lag indica?"** Quantas mensagens já estão no tópico e o grupo ainda não confirmou. Com o Inventário parado, o lag de `vendas.venda-realizada` cresce; ao voltar, o consumidor processa a partir do offset confirmado e o lag volta a zero. Lag sempre alto com o consumidor de pé indica processamento lento → olhar o p95 de `stocksync_eventos_processamento`.
- **"Como vocês rastreiam uma venda entre serviços?"** Duas chaves: `traceId` (técnico, Micrometer Tracing → Zipkin, viaja no header `traceparent` da mensagem) e `correlationId` (de negócio, no envelope, sobrevive à outbox e ao reprocessamento). Os dois aparecem em todo log JSON.
- **"Por que o trace às vezes aparece em dois pedaços?"** A outbox publica numa thread `@Scheduled`, fora da requisição. Ver ADR-008; o `correlationId` liga os dois.
- **"Por que Prometheus + Grafana e não só logs?"** Logs respondem "o que aconteceu com esta venda"; métricas respondem "quantas e com que frequência" (pendentes, DLT, lag) sem ler linha por linha.

## 4. Plano B

| Falha na hora | Ação |
|---|---|
| Docker sem memória (exit 137) | `docker compose stop kafka-ui zipkin` e seguir; Grafana continua |
| Estado sujo de ensaio anterior | `docker compose --profile app down -v && docker compose --profile app up -d` (≈ 2 min; apaga tópicos e bancos) |
| Frontend 502 numa rota | O serviço daquela rota caiu: `docker compose ps`, `docker compose start <svc>`; o nginx reencontra em até 10 s |
| Projetor/rede falhou | Vídeo de backup (§5) |
| K8s não sobe | Mostrar o bloco 9 pelo vídeo e os manifests no editor |

## 5. Ensaios e vídeo de backup

- **Ensaio 1 (Semana 6, terça):** cronometrado, cada um no próprio bloco; anotar o que travou.
- **Ensaio 2 (Semana 6, sexta):** em máquina que **não** é de quem desenvolveu, partindo de `git clone` + README (vale como teste em máquina limpa).
- **Vídeo (D):** gravar o ensaio 2 inteiro (OBS, 1080p, áudio de quem fala), cortar por bloco e deixar o link no README. Duração ≤ 20 min.

Checklist por ensaio:

- [ ] Todos os blocos dentro do tempo.
- [ ] Nenhum comando digitado de memória (copiar deste arquivo).
- [ ] Cada pessoa respondeu pelo menos uma pergunta da lista sem consultar.
- [ ] Problemas anotados viraram issue com dono.
