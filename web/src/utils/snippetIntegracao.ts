import { urlLoaderExemplo } from './dominioPublico'

// Destino "Ao abrir uma tela" sem tela escolhida grava este valor; o widget só exibe se o init() enviar o mesmo.
export const TELA_PADRAO = 'Geral'

/** Sem `async`: o loader precisa criar `window.UserPulse` antes do init() que vem depois; ele baixa o widget.js sem bloquear. */
export function tagLoader(hostname: string): string {
  return `<script src="${urlLoaderExemplo(hostname)}"></script>`
}

/** Só devolve a lista se ela foi obtida para o escopo (tenant/usuário autorizado) atual; `null` = descartar. */
export function sistemasDoEscopo<T>(resposta: { escopo: string; sistemas: T } | null, escopo: string | null): T | null {
  return resposta && resposta.escopo === escopo ? resposta.sistemas : null
}

/** Linha `sistema:` do init() copiado. Só usa identificador real com exatamente um sistema ativo; `null` = não consultado. */
export function linhaSistema(sistemas: { identificador: string; ativo: boolean }[] | null): string {
  const ativos = sistemas?.filter(s => s.ativo) ?? []
  const identificador = ativos.length === 1 ? ativos[0].identificador : ''
  if (!identificador) return 'sistema: "NomeDoSistema", // troque pelo Identificador técnico (Configurações → Sistemas)'
  // `<` escapado: o valor não pode fechar a tag <script> onde o exemplo for colado.
  return `sistema: ${JSON.stringify(identificador).replace(/</g, '\\u003c')}, // Identificador técnico do seu único sistema ativo`
}
