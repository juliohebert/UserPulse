// MOTOR-01D2 — passo de navegação do Tour. Contrato: docs/integracoes/contratos-widget.md.
// O servidor só persiste e entrega rota estática formada por palavras do mesmo vocabulário fechado do gravador
// (espelho de RECORDER_VOCABULARIO em web/public/widget.js; a paridade é provada em tourNavegacao.test.ts).

export const CAPACIDADE_NAVEGACAO = 'nav1'

// MOTOR-01D3: v2 = chegada comprovada pela transição observada origem → destino (navegações consecutivas). Capacidade
// própria na query (`nav=2`), sem trocar `cap=nav1`: servidor anterior a ignora e tour só com v1 não muda.
export const CAPACIDADE_TRANSICAO = '2'

export type NavegacaoPasso =
  | { v: 1; rota: string | null }
  | { v: 2; origem: string | null; rota: string | null }

export const VOCABULARIO_ROTA = new Set((
  'abrir acao acoes action add adicionar agenda agendamento agendamentos ajuda anterior app apply aplicar arquivo ' +
  'aside atendimento avancar back baixar busca buscar button btn cadastrar cadastro cadastros calendar calendario campo cancel ' +
  'cancelar card cartao check checkbox clear cliente clientes close combobox concluir config configuracao ' +
  'configuracoes confirm confirmar content continuar criar dashboard data date delete dialog download drawer ' +
  'dropdown edit editar email entrar enviar excluir export exportar fechar file filter filtrar filtro filtros ' +
  'finalizar footer form gerar header help home icon icone import importar imprimir inicio input item link list ' +
  'lista login logout main menu modal mostrar nav new next nome nova novo number ocultar open option paciente ' +
  'pacientes page pagina painel panel password pedido pedidos perfil pesquisa pesquisar popup prev previous primary print produto ' +
  'produtos profile profissional profissionais convenio convenios proximo radio refresh relatorio relatorios remover report reports reset sair salvar save ' +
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
  const rotaValida = (r: unknown): r is string | null => r === null || rotaSegura(r)
  if (!rotaValida(rota)) return undefined
  if (v === 1) return Object.keys(resto).length === 0 ? { v: 1, rota } : undefined
  const { origem, ...extra } = resto
  if (v !== 2 || Object.keys(extra).length > 0 || !rotaValida(origem)) return undefined
  return origem !== null && origem === rota ? undefined : { v: 2, origem, rota } // destino igual à origem não se comprova
}

type PassoMinimo = { seletor?: string | null; navegacao?: unknown }

const ehTransicao = (passo: PassoMinimo) => lerNavegacao(passo.navegacao)?.v === 2
const verificavel = (n: NavegacaoPasso | null | undefined) => Boolean(n?.rota) && (n?.v !== 2 || Boolean(n.origem))

export const temNavegacao = (passos: readonly PassoMinimo[]) => passos.some(p => p.navegacao != null)

/** Navegação nunca é a última. Antes de outra navegação, as duas precisam ser v2 (comprovadas pela transição). */
export function erroSequenciaNavegacao(passos: readonly PassoMinimo[]): number | null {
  const i = passos.findIndex((p, n) => p.navegacao != null &&
    (!passos[n + 1] || (passos[n + 1].navegacao != null && !(ehTransicao(p) && ehTransicao(passos[n + 1])))))
  return i < 0 ? null : i
}

/** MOTOR-01D3: em cadeia v2 a origem de cada transição é o destino da anterior. Índice do primeiro passo que quebra. */
export function erroContinuidadeNavegacao(passos: readonly PassoMinimo[]): number | null {
  const i = passos.findIndex((p, n) => {
    const atual = lerNavegacao(p.navegacao)
    const antes = n > 0 ? lerNavegacao(passos[n - 1].navegacao) : null
    return atual?.v === 2 && antes?.v === 2 && atual.origem !== antes.rota
  })
  return i < 0 ? null : i
}

/** Pedido que envia passo v2 precisa declarar `nav=2`, mesmo que o tour salvo ainda não tenha nenhum. */
export function declaraTransicao(passos: unknown, nav: unknown): boolean {
  return nav === CAPACIDADE_TRANSICAO || !Array.isArray(passos) ||
    !passos.some(p => p !== null && typeof p === 'object' && ehTransicao(p as PassoMinimo))
}

/** Publicável/executável: passo comum exige seletor; navegação exige rota verificável e sequência válida. */
export function passosExecutaveis(passos: readonly PassoMinimo[]): boolean {
  return passos.length > 0 && erroSequenciaNavegacao(passos) === null && erroContinuidadeNavegacao(passos) === null &&
    passos.every(p => (p.navegacao != null ? verificavel(lerNavegacao(p.navegacao)) : Boolean(p.seletor?.trim())))
}

/** Prévia/gravador (rascunho incompleto vale): o widget precisa da capacidade e o contrato salvo ser conhecido. */
export function widgetCompativel(passos: readonly PassoMinimo[], cap: unknown, nav?: unknown): boolean {
  if (!temNavegacao(passos)) return true
  return cap === CAPACIDADE_NAVEGACAO && passos.every(p => lerNavegacao(p.navegacao) !== undefined) &&
    (nav === CAPACIDADE_TRANSICAO || !passos.some(ehTransicao))
}

/** Uso real: tour sem navegação não muda (legado); com navegação, só compatível E executável por inteiro. */
export function tourEntregavel(passos: readonly PassoMinimo[], cap: unknown, nav?: unknown): boolean {
  if (!temNavegacao(passos)) return true
  return widgetCompativel(passos, cap, nav) && passosExecutaveis(passos)
}

// O PUT substitui os passos: sobre navegação salva, só vale o editor que declara a capacidade E envia `navegacao` em
// todo passo (objeto ou null). Assim remover é sempre explícito; omitir o campo nunca apaga.
// MOTOR-01D3: sobre transição salva, o editor também precisa declarar `nav=2`.
export function edicaoDeclaraNavegacao(passos: unknown, cap: unknown, nav?: unknown, salvos: readonly PassoMinimo[] = []): boolean {
  return cap === CAPACIDADE_NAVEGACAO && (nav === CAPACIDADE_TRANSICAO || !salvos.some(ehTransicao)) && Array.isArray(passos) &&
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
    passos.filter(p => p.navegacao != null).map(p => JSON.stringify(lerNavegacao(p.navegacao)))
  const saldo = rotas(existentes)
  return rotas(novos).some(rota => {
    const i = saldo.indexOf(rota)
    if (i < 0) return true
    saldo.splice(i, 1)
    return false
  })
}
