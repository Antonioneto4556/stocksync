export default function Atualizacao({ segundos, pausado, onAlternar }) {
  return (
    <div className="atualizacao">
      <span role="status">{pausado ? 'Atualização pausada' : `Atualiza a cada ${segundos} s`}</span>
      <button type="button" aria-pressed={pausado} onClick={onAlternar}>
        {pausado ? 'Retomar atualização' : 'Pausar atualização'}
      </button>
    </div>
  );
}
