import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { formatarDataHora, formatarMoeda, idCurto } from '../api/formato';
import { novoUuid } from '../api/idempotencia';
import { inventarioApi } from '../api/inventarioApi';
import { useEnvio } from '../api/useEnvio';
import { usePolling } from '../api/usePolling';
import { buscarVendaPorId, criarVenda } from '../api/vendasApi';
import Mensagem from '../components/Mensagem';
import StatusVenda from '../components/StatusVenda';

const INTERVALO_STATUS_MS = 1000;
const AVISO_PENDENTE_MS = 15000;

let proximaChave = 1;
const itemVazio = () => ({ chave: proximaChave++, produtoId: '', quantidade: '1', precoUnitario: '' });

export default function NovaVenda() {
  const [lojas, setLojas] = useState([]);
  const [produtos, setProdutos] = useState([]);
  const [estoques, setEstoques] = useState([]);
  const [erroCarga, setErroCarga] = useState(null);
  const [lojaId, setLojaId] = useState('');
  const [itens, setItens] = useState(() => [itemVazio()]);
  const [venda, setVenda] = useState(null);
  const { erro, enviando, executar } = useEnvio();

  const tentativa = useRef({ assinatura: null, chave: null });

  useEffect(() => {
    Promise.all([inventarioApi.lojas({ ativo: true }), inventarioApi.produtos({ ativo: true })])
      .then(([l, p]) => {
        setLojas(l.conteudo);
        setProdutos(p.conteudo);
        setErroCarga(null);
      })
      .catch((e) => setErroCarga(`Não foi possível carregar lojas e produtos do Inventário: ${e.message}`));
  }, []);

  useEffect(() => {
    if (!lojaId) {
      setEstoques([]);
      return;
    }
    let vigente = true;
    inventarioApi
      .estoques({ lojaId })
      .then((p) => vigente && setEstoques(p.conteudo))
      .catch(() => vigente && setEstoques([]));
    return () => {
      vigente = false;
    };
  }, [lojaId]);

  const disponivel = (produtoId) => estoques.find((e) => String(e.produtoId) === String(produtoId))?.quantidade;
  const produto = (produtoId) => produtos.find((p) => String(p.id) === String(produtoId));

  const alterarItem = (chave, campo, valorCampo) =>
    setItens((atual) =>
      atual.map((i) => {
        if (i.chave !== chave) return i;
        const novo = { ...i, [campo]: valorCampo };
        if (campo === 'produtoId') {
          const p = produto(valorCampo);
          novo.precoUnitario = p?.preco != null ? String(p.preco) : '';
        }
        return novo;
      }),
    );

  const total = useMemo(
    () => itens.reduce((s, i) => s + (Number(i.quantidade) || 0) * (Number(i.precoUnitario) || 0), 0),
    [itens],
  );

  const itensValidos = itens.filter((i) => i.produtoId && Number(i.quantidade) > 0 && i.precoUnitario !== '');
  const produtosRepetidos = new Set(itens.map((i) => i.produtoId).filter(Boolean)).size !== itens.filter((i) => i.produtoId).length;
  const podeEnviar = lojaId && itensValidos.length === itens.length && !produtosRepetidos && !enviando;

  const enviar = async (ev) => {
    ev.preventDefault();
    const payload = {
      lojaId: Number(lojaId),
      itens: itens.map((i) => ({
        produtoId: Number(i.produtoId),
        quantidade: Number(i.quantidade),
        precoUnitario: Number(i.precoUnitario),
      })),
    };
    const assinatura = JSON.stringify(payload);
    if (tentativa.current.assinatura !== assinatura) {
      tentativa.current = { assinatura, chave: novoUuid() };
    }
    await executar(async () => {
      const criada = await criarVenda(payload, tentativa.current.chave);
      setVenda({ ...criada, enviadaEm: Date.now() });
    });
  };

  const novaVenda = () => {
    setVenda(null);
    setItens([itemVazio()]);
    tentativa.current = { assinatura: null, chave: null };
  };

  if (venda) return <Acompanhamento vendaInicial={venda} nomeLoja={lojas.find((l) => l.id === venda.lojaId)?.nome} produto={produto} onNova={novaVenda} />;

  return (
    <section>
      <div className="cabecalho">
        <h1>Nova venda</h1>
      </div>
      <p className="ajuda">
        A venda é aceita na hora como <strong>pendente</strong>. O Inventário debita todos os itens de uma vez ou
        nenhum; o status muda sozinho nesta tela.
      </p>

      <Mensagem erro={erroCarga} />

      <form className="cartao form-venda" onSubmit={enviar}>
        <label>
          Loja
          <select value={lojaId} onChange={(e) => setLojaId(e.target.value)} required>
            <option value="">Selecione a loja</option>
            {lojas.map((l) => (
              <option key={l.id} value={l.id}>
                {l.nome}
              </option>
            ))}
          </select>
        </label>

        <table className="compacta itens-venda">
          <thead>
            <tr>
              <th>Produto</th>
              <th className="num">Disponível</th>
              <th className="num">Quantidade</th>
              <th className="num">Preço unitário (R$)</th>
              <th className="num">Subtotal</th>
              <th aria-label="Ações" />
            </tr>
          </thead>
          <tbody>
            {itens.map((i, n) => {
              const disp = lojaId && i.produtoId ? disponivel(i.produtoId) : undefined;
              const excede = disp !== undefined && Number(i.quantidade) > disp;
              return (
                <tr key={i.chave} className={excede ? 'linha-baixa' : undefined}>
                  <td>
                    <select
                      aria-label={`Produto do item ${n + 1}`}
                      value={i.produtoId}
                      onChange={(e) => alterarItem(i.chave, 'produtoId', e.target.value)}
                      required
                    >
                      <option value="">Selecione</option>
                      {produtos.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.sku} — {p.nome}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="num">
                    {!lojaId || !i.produtoId ? '—' : disp === undefined ? <span className="motivo">sem estoque</span> : disp}
                  </td>
                  <td className="num">
                    <input
                      aria-label={`Quantidade do item ${n + 1}`}
                      type="number"
                      min="1"
                      step="1"
                      inputMode="numeric"
                      value={i.quantidade}
                      onChange={(e) => alterarItem(i.chave, 'quantidade', e.target.value)}
                      required
                    />
                  </td>
                  <td className="num">
                    <input
                      aria-label={`Preço unitário do item ${n + 1}`}
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      value={i.precoUnitario}
                      onChange={(e) => alterarItem(i.chave, 'precoUnitario', e.target.value)}
                      required
                    />
                  </td>
                  <td className="num">{formatarMoeda((Number(i.quantidade) || 0) * (Number(i.precoUnitario) || 0))}</td>
                  <td className="acoes">
                    <button
                      type="button"
                      onClick={() => setItens((atual) => atual.filter((x) => x.chave !== i.chave))}
                      disabled={itens.length === 1}
                      aria-label={`Remover item ${n + 1}`}
                    >
                      Remover
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4}>
                <button type="button" onClick={() => setItens((atual) => [...atual, itemVazio()])}>
                  Adicionar item
                </button>
              </td>
              <td className="num forte">{formatarMoeda(total)}</td>
              <td />
            </tr>
          </tfoot>
        </table>

        {produtosRepetidos ? (
          <p className="msg msg-erro" role="alert">
            O mesmo produto aparece em dois itens. Some as quantidades em um item só.
          </p>
        ) : null}
        {itens.some((i) => lojaId && i.produtoId && disponivel(i.produtoId) !== undefined && Number(i.quantidade) > disponivel(i.produtoId)) ? (
          <p className="ajuda">
            Há item acima do disponível: a venda será registrada e o Inventário vai rejeitá-la por estoque
            insuficiente, sem debitar nada.
          </p>
        ) : null}

        <Mensagem erro={erro} />
        <div className="botoes">
          <button type="submit" className="primario" disabled={!podeEnviar}>
            {enviando ? 'Registrando…' : 'Registrar venda'}
          </button>
        </div>
      </form>
    </section>
  );
}

function Acompanhamento({ vendaInicial, nomeLoja, produto, onNova }) {
  const [pendente, setPendente] = useState(vendaInicial.status === 'PENDENTE');
  const [agora, setAgora] = useState(Date.now());
  const { dados, erro } = usePolling(() => buscarVendaPorId(vendaInicial.id), INTERVALO_STATUS_MS, [vendaInicial.id], pendente);
  const venda = dados ?? vendaInicial;
  const titulo = useRef(null);

  useEffect(() => {
    titulo.current?.focus();
  }, []);

  useEffect(() => {
    if (venda.status !== 'PENDENTE') setPendente(false);
  }, [venda.status]);

  useEffect(() => {
    if (!pendente) return undefined;
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [pendente]);

  const esperaMs = agora - vendaInicial.enviadaEm;

  return (
    <section>
      <div className="cabecalho">
        <h1 ref={titulo} tabIndex={-1}>
          Venda {idCurto(venda.id)}
        </h1>
        <div className="atualizacao">
          <span role="status">{pendente ? 'Acompanhando o status a cada 1 s' : 'Status final'}</span>
        </div>
      </div>

      <div className="cartao resultado-venda" aria-live="polite">
        <p className="resultado-status">
          <StatusVenda status={venda.status} />
          {venda.status === 'PENDENTE' ? <span className="motivo"> aguardando o Inventário…</span> : null}
          {venda.status === 'CONFIRMADA' ? <span className="motivo"> estoque debitado.</span> : null}
          {venda.status === 'REJEITADA' ? (
            <span className="motivo"> {venda.motivoRejeicao || 'sem motivo informado'}. Nenhum item foi debitado.</span>
          ) : null}
        </p>

        {pendente && esperaMs > AVISO_PENDENTE_MS ? (
          <p className="msg msg-aviso" role="status">
            Ainda pendente após {Math.round(esperaMs / 1000)} s. A venda já está gravada e o evento está no Kafka (ou
            na outbox); se o Inventário estiver fora do ar, ela será processada quando ele voltar.
          </p>
        ) : null}
        <Mensagem erro={erro ? `Falha ao consultar o status: ${erro}` : null} />

        <dl className="detalhes">
          <dt>ID</dt>
          <dd className="sku">{venda.id}</dd>
          <dt>Loja</dt>
          <dd>{nomeLoja ?? `Loja ${venda.lojaId}`}</dd>
          <dt>Registrada em</dt>
          <dd>{formatarDataHora(venda.criadaEm)}</dd>
          <dt>Atualizada em</dt>
          <dd>{formatarDataHora(venda.atualizadaEm)}</dd>
          <dt>Total</dt>
          <dd className="forte">{formatarMoeda(venda.valorTotal)}</dd>
        </dl>

        <table className="compacta">
          <thead>
            <tr>
              <th>Produto</th>
              <th className="num">Quantidade</th>
              <th className="num">Preço unitário</th>
            </tr>
          </thead>
          <tbody>
            {(venda.itens ?? []).map((i) => {
              const p = produto(i.produtoId);
              return (
                <tr key={i.id ?? i.produtoId}>
                  <td>{p ? <><span className="sku">{p.sku}</span> {p.nome}</> : `Produto ${i.produtoId}`}</td>
                  <td className="num">{i.quantidade}</td>
                  <td className="num">{formatarMoeda(i.precoUnitario)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <div className="botoes">
          <Link to="/vendas">Ver todas as vendas</Link>
          <button type="button" className="primario" onClick={onNova}>
            Nova venda
          </button>
        </div>
      </div>
    </section>
  );
}
