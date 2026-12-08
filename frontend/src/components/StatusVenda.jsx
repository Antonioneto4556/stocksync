const ROTULOS = {
  PENDENTE: { classe: 'selo-pendente', texto: 'Pendente' },
  CONFIRMADA: { classe: 'selo-ok', texto: 'Confirmada' },
  REJEITADA: { classe: 'selo-baixo', texto: 'Rejeitada' },
};

export default function StatusVenda({ status }) {
  const r = ROTULOS[status] ?? { classe: 'selo-inativo', texto: status ?? 'Desconhecido' };
  return <span className={`selo ${r.classe}`}>{r.texto}</span>;
}
