import { useState } from 'react';
import { Link } from 'react-router';
import { formatarDataHora, formatarMoeda, idCurto } from '../api/formato';
import { inventarioApi } from '../api/inventarioApi';
import { conteudoDaPagina, totalDaPagina } from '../api/paginas';
import { reposicaoApi } from '../api/reposicaoApi';
import { usePolling } from '../api/usePolling';
import { listarVendas } from '../api/vendasApi';
import Atualizacao from '../components/Atualizacao';
import StatusVenda from '../components/StatusVenda';

const INTERVALO_S = 5;

const FERRAMENTAS = [
  { rotulo: 'Grafana', url: import.meta.env.VITE_GRAFANA_URL ?? 'http://localhost:3001' },
  { rotulo: 'Zipkin', url: import.meta.env.VITE_ZIPKIN_URL ?? 'http://localhost:9411' },
  { rotulo: 'Kafka UI', url: import.meta.env.VITE_KAFKA_UI_URL ?? 'http://localhost:8090' },
  { rotulo: 'Prometheus', url: import.meta.env.VITE_PROMETHEUS_URL ?? 'http://localhost:9090' },
];

const contarVendas = (status) => listarVendas({ status, page: 0, size: 1 }).then(totalDaPagina);

async function carregarPainel() {
  const [pendentes, confirmadas, rejeitadas, ultimas, abaixo, lojas, reposicoes] = await Promise.allSettled([
    contarVendas('PENDENTE'),
    contarVendas('CONFIRMADA'),
    contarVendas('REJEITADA'),
    listarVendas({ page: 0, size: 8 }).then(conteudoDaPagina),
    inventarioApi.estoques({ abaixoDoMinimo: true }),
    inventarioApi.lojas(),
    reposicaoApi.listar(),
  ]);
  return { pendentes, confirmadas, rejeitadas, ultimas, abaixo, lojas, reposicoes };
}

const valor = (r) => (r?.status === 'fulfilled' ? r.value : null);
const falhou = (r) => r?.status === 'rejected';

function Indicador({ titulo, resultado, extrair = (v) => v, destino, rotuloDestino, alerta }) {
  const v = valor(resultado);
  const numero = v === null ? null : extrair(v);
  return (
    <div className={`cartao indicador${alerta && numero > 0 ? ' indicador-alerta' : ''}`}>
      <h2>{titulo}</h2>
      {falhou(resultado) ? (
        <p className="indicador-indisponivel">Serviço indisponível</p>
      ) : (
        <p className="indicador-numero">{numero ?? '…'}</p>
      )}
      {destino ? <Link to={destino}>{rotuloDestino}</Link> : null}
    </div>
  );
}

export default function Painel() {
  const [pausado, setPausado] = useState(false);
  const { dados, erro, carregando } = usePolling(carregarPainel, INTERVALO_S * 1000, [], !pausado);

  const lojas = valor(dados?.lojas)?.conteudo ?? [];
  const nomeLoja = (id) => lojas.find((l) => l.id === id)?.nome ?? `Loja ${id}`;
  const ultimas = valor(dados?.ultimas) ?? [];
  const abaixo = valor(dados?.abaixo)?.conteudo ?? [];
  const reposicoesAbertas = (valor(dados?.reposicoes) ?? []).filter((r) => r.status === 'SOLICITADO');
  const servicosFora = [
    falhou(dados?.pendentes) && 'Vendas',
    falhou(dados?.abaixo) && 'Inventário',
    falhou(dados?.reposicoes) && 'Reposição',
  ].filter(Boolean);

  return (
    <section>
      <div className="cabecalho">
        <h1>Painel</h1>
        <Atualizacao segundos={INTERVALO_S} pausado={pausado} onAlternar={() => setPausado(!pausado)} />
      </div>

      {erro ? (
        <p className="msg msg-erro" role="alert">
          {erro}
        </p>
      ) : null}
      {servicosFora.length > 0 ? (
        <p className="msg msg-erro" role="alert">
          Sem resposta de: {servicosFora.join(', ')}. Os outros números continuam atualizando; vendas novas ficam
          pendentes até o serviço voltar.
        </p>
      ) : null}
      {carregando && !dados ? (
        <p className="vazio" role="status">
          Carregando painel…
        </p>
      ) : null}

      <div className="grade grade-indicadores">
        <Indicador titulo="Vendas pendentes" resultado={dados?.pendentes} destino="/vendas" rotuloDestino="Ver vendas" />
        <Indicador titulo="Vendas confirmadas" resultado={dados?.confirmadas} />
        <Indicador titulo="Vendas rejeitadas" resultado={dados?.rejeitadas} />
        <Indicador
          titulo="Itens abaixo do mínimo"
          resultado={dados?.abaixo}
          extrair={(p) => p.totalItens}
          destino="/estoque"
          rotuloDestino="Ver estoque"
          alerta
        />
        <Indicador
          titulo="Reposições abertas"
          resultado={dados?.reposicoes}
          extrair={(lista) => lista.filter((r) => r.status === 'SOLICITADO').length}
          destino="/reposicoes"
          rotuloDestino="Ver reposições"
        />
      </div>

      <div className="grade grade-2">
        <div className="cartao">
          <div className="cartao-topo">
            <h2>Últimas vendas</h2>
            <Link to="/nova-venda">Nova venda</Link>
          </div>
          {falhou(dados?.ultimas) ? (
            <p className="vazio">Vendas indisponível no momento.</p>
          ) : ultimas.length === 0 && dados ? (
            <p className="vazio">
              Nenhuma venda ainda. Registre a primeira em <Link to="/nova-venda">Nova venda</Link>.
            </p>
          ) : (
            <table className="compacta">
              <thead>
                <tr>
                  <th>Venda</th>
                  <th>Loja</th>
                  <th className="num">Valor</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {ultimas.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <span className="sku" title={v.id}>
                        {idCurto(v.id)}
                      </span>{' '}
                      <span className="motivo">{formatarDataHora(v.criadaEm)}</span>
                    </td>
                    <td>{nomeLoja(v.lojaId)}</td>
                    <td className="num">{formatarMoeda(v.valorTotal)}</td>
                    <td>
                      <StatusVenda status={v.status} />
                      {v.motivoRejeicao ? <div className="motivo">{v.motivoRejeicao}</div> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="cartao">
          <div className="cartao-topo">
            <h2>Itens abaixo do mínimo</h2>
            <Link to="/estoque">Estoque</Link>
          </div>
          {falhou(dados?.abaixo) ? (
            <p className="vazio">Inventário indisponível no momento.</p>
          ) : abaixo.length === 0 && dados ? (
            <p className="vazio">Nenhum item abaixo do mínimo.</p>
          ) : (
            <table className="compacta">
              <thead>
                <tr>
                  <th>Loja</th>
                  <th>Produto</th>
                  <th className="num">Qtd.</th>
                  <th className="num">Mín.</th>
                  <th>Reposição</th>
                </tr>
              </thead>
              <tbody>
                {abaixo.slice(0, 8).map((e) => (
                  <tr key={e.id} className="linha-baixa">
                    <td>{nomeLoja(e.lojaId)}</td>
                    <td>
                      <span className="sku">{e.skuProduto}</span> {e.nomeProduto}
                    </td>
                    <td className="num forte">{e.quantidade}</td>
                    <td className="num">{e.estoqueMinimo}</td>
                    <td>
                      {e.reposicaoPendente ? (
                        <span className="selo selo-reposicao">
                          {e.pedidoReposicaoId ? `#${e.pedidoReposicaoId} a caminho` : 'Solicitada'}
                        </span>
                      ) : (
                        <span className="selo selo-baixo">Sem pedido</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {reposicoesAbertas.length > 0 ? (
            <p className="ajuda">
              {reposicoesAbertas.length} pedido(s) de reposição aguardando recebimento.{' '}
              <Link to="/reposicoes">Confirmar recebimento</Link>
            </p>
          ) : null}
        </div>
      </div>

      <div className="cartao">
        <h2>Observabilidade</h2>
        <p className="ajuda">Dashboards, traces e tópicos usados na demo (abrem em nova aba).</p>
        <ul className="ferramentas">
          {FERRAMENTAS.map((f) => (
            <li key={f.rotulo}>
              <a href={f.url} target="_blank" rel="noreferrer">
                {f.rotulo}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
