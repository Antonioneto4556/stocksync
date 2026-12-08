import { NavLink, Navigate, Route, Routes } from 'react-router';
import Estoque from './pages/Estoque';
import Cadastros from './pages/Cadastros';
import EmConstrucao from './pages/EmConstrucao';
import NovaVenda from './pages/NovaVenda';
import Painel from './pages/Painel';
import VendasPage from './pages/VendasPage';

const ROTAS = [
  { caminho: '/painel', rotulo: 'Painel', elemento: <Painel /> },
  { caminho: '/nova-venda', rotulo: 'Nova venda', elemento: <NovaVenda /> },
  { caminho: '/vendas', rotulo: 'Vendas', elemento: <VendasPage /> },
  { caminho: '/estoque', rotulo: 'Estoque', elemento: <Estoque /> },
  { caminho: '/reposicoes', rotulo: 'Reposições', elemento: <EmConstrucao titulo="Reposições" dono="C" /> },
  { caminho: '/cadastros', rotulo: 'Cadastros', elemento: <Cadastros /> },
];

function NaoEncontrada() {
  return (
    <section>
      <h1>Página não encontrada</h1>
      <p className="vazio">
        Este endereço não existe. Volte ao <NavLink to="/painel">Painel</NavLink>.
      </p>
    </section>
  );
}

export default function App() {
  return (
    <div className="shell">
      <a className="pular" href="#conteudo">
        Pular para o conteúdo
      </a>
      <header className="topo">
        <span className="marca">StockSync</span>
        <nav>
          {ROTAS.map((r) => (
            <NavLink key={r.caminho} to={r.caminho}>
              {r.rotulo}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="conteudo" id="conteudo" tabIndex={-1}>
        <Routes>
          <Route path="/" element={<Navigate to="/painel" replace />} />
          {ROTAS.map((r) => (
            <Route key={r.caminho} path={r.caminho} element={r.elemento} />
          ))}
          <Route path="*" element={<NaoEncontrada />} />
        </Routes>
      </main>
    </div>
  );
}
