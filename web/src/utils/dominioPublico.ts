// DOM-01 — regras por hostname do painel. Comparação exata contra lista fechada: nunca montar URL a partir de um
// hostname arbitrário nem de parâmetro do usuário.
const DOMINIO_PROPRIO = 'userpulse.com.br'

const LOADER_PADRAO = 'https://userpulse-prod.onrender.com/widget-loader.js'
const LOADERS_POR_HOST = new Map([
  [DOMINIO_PROPRIO, 'https://userpulse.com.br/widget-loader.js'],
  ['userpulse-866c.onrender.com', 'https://userpulse-866c.onrender.com/widget-loader.js'],
])

/** URL do loader nos snippets de exemplo; fora da lista vale o endereço anterior. */
export function urlLoaderExemplo(hostname: string): string {
  return LOADERS_POR_HOST.get(hostname) ?? LOADER_PADRAO
}

/** Só o visitante sem sessão, na raiz do domínio próprio, vai para a apresentação. */
export function raizVaiParaApresentacao(hostname: string, pathname: string, autenticado: boolean): boolean {
  return !autenticado && hostname === DOMINIO_PROPRIO && pathname === '/'
}
