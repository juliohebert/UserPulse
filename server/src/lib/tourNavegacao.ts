// MOTOR-01D2 — passo de navegação do Tour. Contrato: docs/integracoes/contratos-widget.md.
// O servidor só persiste e entrega rota estática formada por palavras do mesmo vocabulário fechado do gravador
// (espelho de RECORDER_VOCABULARIO em web/public/widget.js; a paridade é provada em tourNavegacao.test.ts).

export const CAPACIDADE_NAVEGACAO = 'nav1'

export interface NavegacaoPasso { v: 1; rota: string | null }

export const VOCABULARIO_ROTA = new Set((
  'abrir acao acoes action add adicionar agenda agendamento agendamentos ajuda anterior app apply aplicar arquivo ' +
  'aside avancar back baixar busca buscar button btn cadastrar cadastro cadastros calendar calendario campo cancel ' +
  'cancelar card cartao check checkbox clear cliente clientes close combobox concluir config configuracao ' +
  'configuracoes confirm confirmar content continuar criar dashboard data date delete dialog download drawer ' +
  'dropdown edit editar email entrar enviar excluir export exportar fechar file filter filtrar filtro filtros ' +
  'finalizar footer form gerar header help home icon icone import importar imprimir inicio input item link list ' +
  'lista login logout main menu modal mostrar nav new next nome nova novo number ocultar open option paciente ' +
  'pacientes page pagina painel panel password pedido pedidos perfil pesquisa pesquisar popup prev previous primary print produto ' +
  'produtos profile proximo radio refresh relatorio relatorios remover report reports reset sair salvar save ' +
  'search secondary section select selecionar send settings show sidebar status step submit tab tabela table ' +
  'tabs tel text titulo toggle toolbar topbar update upload url usuario usuarios ver view voltar wizard'
).split(' '))

const SEGMENTO = /^[A-Za-z]+(?:[-_][A-Za-z]+)*$/

function segmentoSeguro(valor: string): boolean {
  if (valor.length > 50 || !SEGMENTO.test(valor)) return false
  return valor.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase().split(/[-_]/).every(p => VOCABULARIO_ROTA.has(p))
}

function caminhoCanonico(caminho: string): boolean {
  return caminho === '/' || (caminho.startsWith('/') && caminho.slice(1).split('/').every(segmentoSeguro))
}

/** "/a/b" ou, em rota por hash, "/a#/b". Sem origem, query, ID, barra final ou texto fora do vocabulário. */
export function rotaSegura(rota: unknown): rota is string {
  if (typeof rota !== 'string' || rota.length > 200) return false
  const partes = rota.split('#')
  return partes.length <= 2 && partes.every(caminhoCanonico)
}

/** null = passo comum; undefined = formato inválido (versão desconhecida, chave extra ou rota insegura). */
export function lerNavegacao(valor: unknown): NavegacaoPasso | null | undefined {
  if (valor === undefined || valor === null) return null
  if (typeof valor !== 'object' || Array.isArray(valor)) return undefined
  const { v, rota, ...resto } = valor as Record<string, unknown>
  if (v !== 1 || Object.keys(resto).length > 0) return undefined
  if (rota === null) return { v: 1, rota: null }
  return rotaSegura(rota) ? { v: 1, rota } : undefined
}

type PassoMinimo = { seletor?: string | null; navegacao?: unknown }

export const temNavegacao = (passos: readonly PassoMinimo[]) => passos.some(p => p.navegacao != null)

/** Chegada só se comprova pelo alvo do passo seguinte: navegação nunca é a última nem antecede outra navegação. */
export function erroSequenciaNavegacao(passos: readonly PassoMinimo[]): number | null {
  const i = passos.findIndex((p, n) => p.navegacao != null && (!passos[n + 1] || passos[n + 1].navegacao != null))
  return i < 0 ? null : i
}

/** Publicável/executável: passo comum exige seletor; navegação exige rota verificável e sequência válida. */
export function passosExecutaveis(passos: readonly PassoMinimo[]): boolean {
  return passos.length > 0 && erroSequenciaNavegacao(passos) === null &&
    passos.every(p => (p.navegacao != null ? Boolean(lerNavegacao(p.navegacao)?.rota) : Boolean(p.seletor?.trim())))
}

/** Prévia/gravador (rascunho incompleto vale): o widget precisa da capacidade e o contrato salvo ser conhecido. */
export function widgetCompativel(passos: readonly PassoMinimo[], cap: unknown): boolean {
  if (!temNavegacao(passos)) return true
  return cap === CAPACIDADE_NAVEGACAO && passos.every(p => lerNavegacao(p.navegacao) !== undefined)
}

/** Uso real: tour sem navegação não muda (legado); com navegação, só compatível E executável por inteiro. */
export function tourEntregavel(passos: readonly PassoMinimo[], cap: unknown): boolean {
  if (!temNavegacao(passos)) return true
  return widgetCompativel(passos, cap) && passosExecutaveis(passos)
}

// O PUT substitui os passos: sobre navegação salva, só vale o editor que declara a capacidade E envia `navegacao` em
// todo passo (objeto ou null). Assim remover é sempre explícito; omitir o campo nunca apaga.
export function edicaoDeclaraNavegacao(passos: unknown, cap: unknown): boolean {
  return cap === CAPACIDADE_NAVEGACAO && Array.isArray(passos) &&
    passos.every(p => p !== null && typeof p === 'object' && (p as PassoMinimo).navegacao !== undefined)
}

export const MENSAGEM_EDITOR_DESATUALIZADO =
  'Este tour tem navegação entre telas e o pedido não veio do editor atualizado. Nada foi salvo. Recarregue a página e faça a alteração novamente.'

// ─── Gate do recurso ────────────────────────────────────────────────────────
// Desligado por padrão: o servidor pode subir (e continuar entregando o que já existe) sem permitir navegação NOVA.
export const navegacaoHabilitada = (env: NodeJS.ProcessEnv = process.env): boolean => env.TOUR_NAVEGACAO_ENABLED === 'true'

export const MENSAGEM_NAVEGACAO_DESABILITADA =
  'A navegação entre telas ainda não está habilitada neste ambiente. Remova a espera de navegação para continuar.'

/** Há navegação em `novos` que não existia em `existentes`? Manter ou remover as já salvas não conta. */
export function introduzNavegacao(novos: readonly PassoMinimo[], existentes: readonly PassoMinimo[]): boolean {
  const rotas = (passos: readonly PassoMinimo[]) =>
    passos.filter(p => p.navegacao != null).map(p => String(lerNavegacao(p.navegacao)?.rota))
  const saldo = rotas(existentes)
  return rotas(novos).some(rota => {
    const i = saldo.indexOf(rota)
    if (i < 0) return true
    saldo.splice(i, 1)
    return false
  })
}
