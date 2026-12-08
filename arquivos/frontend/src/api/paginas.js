export function totalDaPagina(pagina) {
  return pagina?.page?.totalElements ?? pagina?.totalElements ?? pagina?.content?.length ?? 0;
}

export function conteudoDaPagina(pagina) {
  return pagina?.content ?? [];
}
