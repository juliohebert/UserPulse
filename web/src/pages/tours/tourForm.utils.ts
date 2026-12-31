import type { GatilhoTour, NavegacaoPasso, RegraSegmentacaoTour } from '../../types'
import { formatarListaSegmentacao, parseListaSegmentacao } from '../campanhas/campanhaForm.utils'

// Texto digitado num campo de lista (segmentação): continua cru enquanto
// representar a mesma lista; só é reescrito quando ela muda por fora.
export function sincronizarTextoLista(texto: string, lista: string[]): string {
  const externo = formatarListaSegmentacao(lista)
  return formatarListaSegmentacao(parseListaSegmentacao(texto)) === externo ? texto : externo
}

interface PassoResumo {
  titulo: string
  descricao: string
  seletor: string
  seletor_confirmacao: string
  secao: string
  acao_ao_avancar: string
  modo_avanco_interacao: string
  navegacao?: NavegacaoPasso | null
}

// Espelha o servidor: v2 precisa de origem e destino.
export const navegacaoVerificavel = (n: NavegacaoPasso) => Boolean(n.rota) && (n.v !== 2 || Boolean(n.origem))

// Espelha o servidor: em cadeia v2 a origem é o destino da navegação anterior. -1 = contínua.
export const passoForaDaCadeia = (passos: ReadonlyArray<{ navegacao?: NavegacaoPasso | null }>) => passos.findIndex((p, i) => {
  const antes = passos[i - 1]?.navegacao
  return p.navegacao?.v === 2 && antes?.v === 2 && p.navegacao.origem !== antes.rota
})

// O que falta no passo para o widget conseguir conduzir a pessoa.
export function pendenciaPasso(p: PassoResumo): 'elemento' | 'confirmacao' | 'navegacao' | null {
  // Na navegação o item destacado é opcional; sem rota verificável o tour não pode ser publicado.
  if (p.navegacao) return navegacaoVerificavel(p.navegacao) ? null : 'navegacao'
  if (!p.seletor.trim()) return 'elemento'
  const esperaOutro = p.modo_avanco_interacao === 'ao_aparecer_elemento' || p.modo_avanco_interacao === 'ao_sumir_elemento'
  return esperaOutro && !p.seletor_confirmacao.trim() ? 'confirmacao' : null
}

// Espelha o player (widget.js): ele só clica na navegação assistida, em ação liberada pelo sistema hospedeiro.
export function descreverAvancoPasso(p: PassoResumo): string {
  if (p.navegacao) {
    return navegacaoVerificavel(p.navegacao)
      ? 'A pessoa abre a próxima tela; o tour continua quando ela aparecer.'
      : 'Esta navegação não pode ser verificada. O tour não pode ser ativado nem usado em Jornada com ela.'
  }
  const modo = p.modo_avanco_interacao || 'manual'
  if (modo === 'ao_alterar_valor') return 'O tour continua quando a pessoa preencher o campo destacado.'
  if (modo === 'ao_clicar' && p.acao_ao_avancar === 'abrir_com_proximo') {
    return 'Se o sistema liberar esta ação, Próximo abre o item e o tour continua quando a tela aparecer. Se não, a pessoa clica no item.'
  }
  if (modo === 'ao_clicar' || (modo === 'manual' && p.acao_ao_avancar === 'clicar_elemento')) {
    return 'A pessoa clica no item destacado para continuar.'
  }
  if (modo === 'ao_aparecer_elemento') return 'O tour continua quando outro item aparecer na tela.'
  if (modo === 'ao_sumir_elemento') return 'O tour continua quando outro item sumir da tela.'
  return 'A pessoa lê a orientação e clica em Próximo.'
}

// Orientação do editor. Não valida nem bloqueia: quem faz isso é o envio do formulário.
export function proximoPassoTour(estado: { titulo: string; passos: PassoResumo[]; isEdit: boolean; sujo: boolean }): string {
  const { titulo, passos, isEdit, sujo } = estado
  if (!temPassosPreenchidos(passos)) {
    return 'Grave o caminho no seu sistema: use “Gravar fluxo” ou “Editar fluxo”, no topo. Se preferir, escreva os passos.'
  }
  if (passos.some(p => !p.titulo.trim())) return 'Dê um título a cada passo.'
  if (!titulo.trim()) return 'Dê um nome ao tour, na seção Geral.'
  if (!isEdit) return 'Confira os passos e clique em “Revisar e criar”. O teste fica disponível depois de criar.'
  if (sujo) return 'Clique em “Revisar e salvar”. O teste usa a última versão salva.'
  return 'Clique em “Testar tour” para conferir no sistema real. Onde ele aparece é definido em “Exibição e distribuição” ou na Jornada.'
}

// Gatilho "elemento": o tipo salvo não muda ao editar o valor. Sem tipo mas
// com valor, o widget lê como data-cy; gatilho novo continua nascendo CSS.
export function tipoSeletorGatilho(gatilho: GatilhoTour): NonNullable<GatilhoTour['seletor_tipo']> {
  return gatilho.seletor_tipo ?? (gatilho.seletor ? 'data_cy' : 'css')
}

const TIPOS_GATILHO = ['entrada_tela', 'url', 'elemento', 'botao_ajuda', 'manual', 'evento']

// Gatilho elemento cujo tipo de identificação o backend recusa e que precisa de
// escolha explícita. Sem tipo e sem valor não entra: digitar já define o tipo.
export function tipoSeletorInvalido(g: GatilhoTour): boolean {
  return g.tipo === 'elemento'
    && Boolean(g.seletor_tipo || g.seletor?.trim())
    && !['data_cy', 'id', 'css'].includes(g.seletor_tipo?.trim() ?? '')
}

// Espelha validarGatilhosTour (server/src/lib/tourContracts.ts), aplicado em todo
// salvamento, inclusive de rascunho. Não criar exigência que o backend não tenha.
export function errosGatilhos(gatilhos: GatilhoTour[]): Array<{ indice: number; mensagem: string }> {
  return gatilhos.flatMap((g, indice) => {
    const mensagem =
      !TIPOS_GATILHO.includes(g.tipo) ? 'Escolha o tipo do gatilho.'
      : tipoSeletorInvalido(g) ? 'Escolha o tipo de identificação do elemento.'
      : g.tipo === 'entrada_tela' && !g.tela?.trim() ? 'Informe o nome da tela.'
      : g.tipo === 'url' && !g.url_contem?.trim() ? 'Informe o trecho do endereço (URL).'
      : g.tipo === 'evento' && !g.evento?.trim() ? 'Informe o nome do evento.'
      : g.tipo === 'elemento' && !g.seletor?.trim() ? 'Informe a identificação do elemento.'
      : null
    return mensagem ? [{ indice, mensagem }] : []
  })
}

// Mesmo critério do backend, que confere o intervalo mesmo sem uso independente.
export function intervaloInvalido(frequencia: string, intervalo: string): boolean {
  return frequencia === 'intervalo_dias' && !(Number.isInteger(Number(intervalo)) && Number(intervalo) > 0)
}

// Sistema pré-selecionado num tour novo. Pelo atalho de gravação, havendo mais de um ativo, a escolha é da pessoa.
export function sistemaInicialDoNovoTour<T extends { ativo: boolean; padrao: boolean }>(
  sistemas: T[], atalhoGravacao: boolean,
): T | undefined {
  if (atalhoGravacao && sistemas.filter(s => s.ativo).length > 1) return undefined
  return sistemas.find(s => s.padrao && s.ativo) ?? sistemas[0]
}

// Há algo que a substituição pelos passos gravados apagaria? Só o passo vazio inicial não conta.
export function temPassosPreenchidos(
  passos: Array<{ titulo: string; descricao: string; seletor: string; seletor_confirmacao: string; secao: string }>,
): boolean {
  return passos.length > 1 || passos.some(p => [p.titulo, p.descricao, p.seletor, p.seletor_confirmacao, p.secao].some(v => v.trim()))
}

interface Destino {
  modo_identificacao: string
  tela: string
  data_cy: string
  url_contem: string
}

function valorDestino(form: Destino): string {
  const valor = form.modo_identificacao === 'data_cy' ? form.data_cy
    : form.modo_identificacao === 'url_contem' ? form.url_contem : form.tela
  return valor.trim()
}

// Gatilho equivalente ao destino (mesma correspondência de gatilhosLegados no
// backend). Só sugestão: null sem destino ou quando já existe um igual.
export function sugerirGatilho(form: Destino & { gatilhos: GatilhoTour[] }): GatilhoTour | null {
  const valor = valorDestino(form)
  if (!valor) return null
  if (form.modo_identificacao === 'data_cy') {
    const existe = form.gatilhos.some(g => g.tipo === 'elemento' && g.seletor?.trim() === valor && tipoSeletorGatilho(g) === 'data_cy')
    return existe ? null : { tipo: 'elemento', seletor_tipo: 'data_cy', seletor: valor }
  }
  if (form.modo_identificacao === 'url_contem') {
    return form.gatilhos.some(g => g.tipo === 'url' && g.url_contem?.trim() === valor) ? null : { tipo: 'url', url_contem: valor }
  }
  return form.gatilhos.some(g => g.tipo === 'entrada_tela' && g.tela?.trim() === valor) ? null : { tipo: 'entrada_tela', tela: valor }
}

type ValoresDestino = Pick<Destino, 'tela' | 'data_cy' | 'url_contem'>

// Conferência pendente após trocar o sistema: de onde os itens vieram e o
// destino herdado, para saber se ele já foi substituído.
export interface PendenciaSistema {
  origem: string
  destino: ValoresDestino
}

const CAMPOS_DESTINO = ['tela', 'data_cy', 'url_contem'] as const

function copiarDestino({ tela, data_cy, url_contem }: ValoresDestino): ValoresDestino {
  return { tela, data_cy, url_contem }
}

// Gatilhos com valor próprio do sistema (manual/botão de ajuda não têm) e domínios.
function temGatilhoOuDominio(gatilhos: GatilhoTour[], dominios: string[]): boolean {
  return dominios.length > 0 || gatilhos.some(g => [g.tela, g.url_contem, g.seletor, g.evento].some(v => v?.trim()))
}

// O destino do modo atual ainda é o que veio do sistema anterior.
export function destinoHerdado(pendencia: PendenciaSistema | null, form: Destino): boolean {
  const atual = valorDestino(form)
  return Boolean(pendencia && atual && atual === valorDestino({ ...pendencia.destino, modo_identificacao: form.modo_identificacao }))
}

// `form` é o estado com o destino de antes da troca (null = nada a conferir).
export function pendenciaAposTrocaDeSistema(
  pendencia: PendenciaSistema | null, anterior: string, novo: string,
  form: Destino & { gatilhos: GatilhoTour[] }, dominios: string[],
): PendenciaSistema | null {
  const de = anterior.trim()
  const para = novo.trim()
  if (de === para) return pendencia
  if (!valorDestino(form) && !temGatilhoOuDominio(form.gatilhos, dominios)) return null
  if (pendencia?.origem === para) {
    // Voltou ao original: só resta conferir um destino preenchido no intervalo.
    return valorDestino(form) && !destinoHerdado(pendencia, form) ? { origem: de, destino: copiarDestino(form) } : null
  }
  const origem = pendencia?.origem ?? de
  return origem ? { origem, destino: copiarDestino(form) } : null
}

// Após editar, escolher ou limpar o destino: a pendência só termina sozinha se
// não sobrar destino herdado, gatilho específico nem domínio.
export function pendenciaAposDestino(
  pendencia: PendenciaSistema | null, form: ValoresDestino & { gatilhos: GatilhoTour[] }, dominios: string[],
): PendenciaSistema | null {
  if (!pendencia) return null
  const sobraDestino = CAMPOS_DESTINO.some(campo => form[campo].trim() && form[campo] === pendencia.destino[campo])
  return sobraDestino || temGatilhoOuDominio(form.gatilhos, dominios) ? pendencia : null
}

interface UsoTour {
  ativo: boolean
  permite_autonomo: boolean
  gatilhos: GatilhoTour[]
}

// Regra atual de GET /api/widget/tour, usada por iniciarTour(slug).
export function inicioPorIntegracao(tour: UsoTour): 'disponivel' | 'sem_manual' | 'indisponivel' {
  if (!tour.ativo || !tour.permite_autonomo) return 'indisponivel'
  return tour.gatilhos.some(g => g.tipo === 'manual') ? 'disponivel' : 'sem_manual'
}

export function descreverUsoIndependente(uso: UsoTour & { permite_jornada: boolean }): string {
  if (!uso.permite_autonomo) return uso.permite_jornada ? 'Somente dentro de Jornadas.' : 'Escolha onde o tour será usado.'
  if (!uso.ativo) return `Inativa: não abre sozinho nem pela integração.${uso.permite_jornada ? ' Continua disponível para Jornadas.' : ''}`
  if (uso.gatilhos.length === 0) return 'Ativa, mas sem gatilho: adicione ao menos um para salvar.'
  if (uso.gatilhos.some(g => ['entrada_tela', 'url', 'elemento'].includes(g.tipo))) return 'Ativa: pode abrir sozinho quando um gatilho for atendido.'
  if (uso.gatilhos.some(g => g.tipo !== 'manual')) return 'Ativa: abre somente quando o usuário ou o sistema acionar o gatilho.'
  return 'Ativa: abre somente pelo comando de integração, nunca sozinho.'
}

interface FormTour {
  descricao: string
  modo_identificacao: string
  tela: string
  data_cy: string
  url_contem: string
  prioridade: string
  frequencia: string
  frequencia_intervalo_dias: string
}

interface PassoTour {
  titulo: string
  descricao: string
  seletor_tipo: string
  seletor: string
  tooltip_posicao: string
  acao_ao_avancar: string
  modo_avanco_interacao: string
  seletor_confirmacao: string
  secao: string
  navegacao?: NavegacaoPasso | null
  politica_alvo?: 1 | null
}

// MOTOR-01D2/01C2: a edição declara que este painel entende navegação e alvo único (ver `atualizar` no servidor).
export const caminhoEdicaoTour = (id: string) => `/tours/${id}?cap=nav1&alvo=1&nav=2`

// Passos colados/copiados. Com alvo único o envelope é v3 e usa `passos_v3`: painel antigo recusa em vez de descartar.
export function envelopePassos(passos: Array<{ navegacao?: unknown; politica_alvo?: unknown }>) {
  if (passos.some(p => p.politica_alvo)) return { formato: 'userpulse.tour.v3', tour: { passos_v3: passos } }
  return { formato: passos.some(p => p.navegacao) ? 'userpulse.tour.v2' : 'userpulse.tour.v1', tour: { passos } }
}

export const passosDoEnvelope = (tour: Record<string, unknown>): unknown => tour.passos_v3 ?? tour.passos

// Corpo enviado em POST/PUT /tours: só o que é persistido.
export function payloadTour<F extends FormTour>(form: F, passos: PassoTour[], regras: RegraSegmentacaoTour[]) {
  const segmentado = regras.length > 0
  return {
    ...form,
    descricao: form.descricao || null,
    tela: form.modo_identificacao === 'sistema_tela' ? form.tela : '',
    data_cy: form.modo_identificacao === 'data_cy' ? form.data_cy : null,
    url_contem: form.modo_identificacao === 'url_contem' ? form.url_contem : null,
    prioridade: Number(form.prioridade || 0),
    publico_geral: !segmentado,
    frequencia_intervalo_dias: form.frequencia === 'intervalo_dias' ? Number(form.frequencia_intervalo_dias) : null,
    segmentacao_regras: segmentado
      ? regras.map(r => ({ campo: r.campo, operador: r.operador, valor: r.valor.trim() }))
      : null,
    passos: passos.map(p => ({
      titulo: p.titulo.trim(),
      descricao: p.descricao.trim() || null,
      seletor_tipo: p.seletor_tipo,
      seletor: p.seletor.trim(),
      tooltip_posicao: p.tooltip_posicao,
      acao_ao_avancar: p.acao_ao_avancar,
      modo_avanco_interacao: p.modo_avanco_interacao,
      seletor_confirmacao: p.seletor_confirmacao.trim() || null,
      secao: p.secao.trim() || null,
      // MOTOR-01D2: sempre presente (null = passo comum). O servidor recusa a omissão sobre tour com navegação.
      navegacao: p.navegacao ?? null,
      // MOTOR-01C2: sempre presente (null = legado). O servidor recusa a omissão sobre tour com alvo único.
      politica_alvo: p.politica_alvo ?? null,
    })),
  }
}

// Assinatura canônica do payload: ordem das chaves e das regras de segmentação não conta como alteração.
export function assinaturaTour<F extends FormTour>(form: F, passos: PassoTour[], regras: RegraSegmentacaoTour[]): string {
  const ordenadas = [...regras].sort((a, b) => `${a.campo}|${a.operador}|${a.valor}`.localeCompare(`${b.campo}|${b.operador}|${b.valor}`))
  return JSON.stringify(payloadTour(form, passos, ordenadas), (_chave, valor) =>
    valor && typeof valor === 'object' && !Array.isArray(valor)
      ? Object.fromEntries(Object.entries(valor).sort(([a], [b]) => a.localeCompare(b)))
      : valor)
}
