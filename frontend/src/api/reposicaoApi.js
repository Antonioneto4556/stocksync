import { requisicao } from './http';

const BASE = '/api/reposicao';

export const reposicaoApi = {
  listar: () => requisicao(`${BASE}/reposicoes`),
  buscar: (id) => requisicao(`${BASE}/reposicoes/${id}`),
  concluir: (id) => requisicao(`${BASE}/reposicoes/${id}/concluir`, { method: 'POST' }),
};
