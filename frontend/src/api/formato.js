const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const dataHora = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'medium' });

export const formatarMoeda = (valor) => moeda.format(Number(valor ?? 0));
export const formatarDataHora = (iso) => (iso ? dataHora.format(new Date(iso)) : '—');
export const idCurto = (uuid) => (uuid ? String(uuid).slice(0, 8) : '—');
