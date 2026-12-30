import { HttpError } from '../services/api'
import type { AutorizacaoPreviaResposta, NavegacaoPasso, Sistema } from '../types'

// SEC-PREVIEW-01C — abertura de prévia/gravador com autorização emitida a cada clique. Módulo puro (node:test).
// Contrato: docs/integracoes/contratos-widget.md. Nada aqui grava em storage nem loga token, URL ou rascunho.
// A validação local é só UX: o backend é a autoridade.

export type ParametroAutorizacao = 'userpulse_autorizacao_tour' | 'userpulse_autorizacao_jornada'

export const PASSOS_MAX = 100
export const TITULO_MAX = 200
export const DESCRICAO_MAX = 2000

// Parâmetros do próprio UserPulse (atuais e antigos): saem do destino antes de anexar o token novo.
const PARAM_PROPRIO_RE = /^(userpulse_(autorizacao_(tour|jornada)|preview|recorder|jornada_preview)|up_(preview|rec)_[a-z]+)$/
const HOSTS_LOCAIS = new Set(['localhost', '127.0.0.1', '[::1]'])
const semProprios = (query: string) => query.split('&').filter(par => !PARAM_PROPRIO_RE.test(par.split('=')[0])).join('&')

function lerHttp(valor: string | null | undefined): URL | null {
  try {
    const url = new URL((valor ?? '').trim())
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}

/** Espelho de `origemAutorizada` do backend: origem da `url_base` ou HTTPS/porta padrão em `dominios`; HTTP só local. */
export function validarDestino(
  texto: string,
  sistema: Pick<Sistema, 'url_base' | 'dominios'>,
): { url: string; origin: string } | { erro: string } {
  const alvo = lerHttp(texto)
  if (!alvo) return { erro: 'Informe uma URL completa http(s), sem usuário ou senha, ex.: https://meusistema.com/app' }
  const igualBase = lerHttp(sistema.url_base)?.origin === alvo.origin
  const permitido = alvo.protocol === 'http:'
    ? igualBase && HOSTS_LOCAIS.has(alvo.hostname)
    : igualBase || (!alvo.port && (sistema.dominios ?? []).some(d => d.trim().toLowerCase() === alvo.hostname))
  if (!permitido) {
    return { erro: 'A URL não pertence aos endereços cadastrados neste sistema (URL base ou domínios). Ajuste a URL ou o cadastro em Sistemas.' }
  }
  return { url: alvo.href, origin: alvo.origin }
}

/** Anexa o token SOMENTE ao fragmento, preservando query legítima, rota hash de SPA e âncora. */
export function montarUrlAutorizada(alvo: string, parametro: ParametroAutorizacao, token: string): string {
  if (!/^[A-Za-z0-9._-]+$/.test(token)) throw new Error('Autorização inválida.')
  const href = new URL(alvo).href
  const inicioHash = href.indexOf('#')
  const antes = inicioHash < 0 ? href : href.slice(0, inicioHash)
  const fragmento = inicioHash < 0 ? '' : href.slice(inicioHash + 1)
  const inicioBusca = antes.indexOf('?')
  const busca = inicioBusca < 0 ? '' : semProprios(antes.slice(inicioBusca + 1))
  const corte = fragmento.indexOf('?')
  const rotaHash = /^!?\//.test(fragmento)
  // Host com router que corta a URL no "?" para reconhecer a rota: sem query, o fragmento ficaria colado no caminho.
  // Não é segredo; o nome casa com `up_preview_*`, que o widget (mesmo em cache) e este painel já removem.
  const query = !busca && parametro === 'userpulse_autorizacao_jornada' && corte < 0 && !rotaHash ? 'up_preview_route=1' : busca
  const base = (inicioBusca < 0 ? antes : antes.slice(0, inicioBusca)) + (query ? `?${query}` : '')

  const novo = `${parametro}=${token}`
  const juntar = (params: string) => [semProprios(params), novo].filter(Boolean).join('&')
  if (corte >= 0) return `${base}#${fragmento.slice(0, corte)}?${juntar(fragmento.slice(corte + 1))}`
  // Rota hash ("#/x" ou "#!/x") recebe query própria; âncora ou parâmetros soltos recebem "&".
  if (rotaHash) return `${base}#${fragmento}?${novo}`
  return `${base}#${juntar(fragmento)}`
}

export interface PassoRascunho {
  titulo: string
  descricao: string | null
  seletor_tipo: string
  seletor: string
  tooltip_posicao: string
  acao_ao_avancar: string
  modo_avanco_interacao: string
  seletor_confirmacao: string | null
  secao: string | null
  navegacao?: NavegacaoPasso | null
  politica_alvo?: 1 | null
}

export interface DadosPedidoTour {
  modo: 'previa' | 'gravador'
  sistemaId: string
  titulo: string
  descricao: string
  prioridade: number
  tourExistente?: boolean
  passos: PassoRascunho[]
}

/** Corpo do POST só com os campos aceitos pelo schema estrito; a origem é informada na hora do envio. */
export function montarPedidoTour(dados: DadosPedidoTour): { corpo: (origin: string) => Record<string, unknown> } | { erro: string } {
  const titulo = dados.titulo.trim()
  const descricao = dados.descricao.trim()
  if (titulo.length > TITULO_MAX) return { erro: `O título passa de ${TITULO_MAX} caracteres. Encurte para continuar.` }
  if (descricao.length > DESCRICAO_MAX) return { erro: `A descrição passa de ${DESCRICAO_MAX} caracteres. Encurte para continuar.` }
  if (dados.modo === 'previa' && dados.passos.length === 0) return { erro: 'Informe ao menos um passo com título para testar.' }
  if (dados.passos.length > PASSOS_MAX) return { erro: `São no máximo ${PASSOS_MAX} passos por autorização. Divida em Tours menores.` }
  const passos = dados.passos.map(p => ({
    titulo: p.titulo,
    descricao: p.descricao,
    seletor_tipo: p.seletor_tipo,
    seletor: p.seletor,
    tooltip_posicao: p.tooltip_posicao,
    acao_ao_avancar: p.acao_ao_avancar,
    modo_avanco_interacao: p.modo_avanco_interacao,
    seletor_confirmacao: p.seletor_confirmacao,
    secao: p.secao,
    ...(p.navegacao && { navegacao: p.navegacao }),
    ...(p.politica_alvo && { politica_alvo: p.politica_alvo }),
  }))
  return {
    corpo: origin => ({
      modo: dados.modo,
      sistema_id: dados.sistemaId,
      url: origin,
      titulo,
      descricao,
      prioridade: Number.isInteger(dados.prioridade) ? dados.prioridade : 0,
      tour_existente: !!dados.tourExistente,
      passos,
    }),
  }
}

/** Passos salvos ou do formulário no formato aceito pela autorização; passo sem título não vai. */
export function passosParaAutorizacao(lista: PassoRascunho[]): PassoRascunho[] {
  return lista
    .filter(p => p.titulo.trim())
    .map(p => ({
      titulo: p.titulo,
      descricao: p.descricao || null,
      seletor_tipo: p.seletor_tipo,
      seletor: p.seletor,
      tooltip_posicao: p.tooltip_posicao,
      acao_ao_avancar: p.acao_ao_avancar || 'apenas_avancar',
      modo_avanco_interacao: p.modo_avanco_interacao || 'manual',
      seletor_confirmacao: p.seletor_confirmacao || null,
      secao: p.secao || null,
      ...(p.navegacao && { navegacao: p.navegacao }),
      ...(p.politica_alvo && { politica_alvo: p.politica_alvo }),
    }))
}

/** Sistema ativo cujo identificador é o do Tour (único por tenant). */
export function sistemaDoTour<T extends Pick<Sistema, 'identificador' | 'ativo'>>(sistemas: T[], identificador: string): T | undefined {
  return sistemas.find(s => s.ativo && s.identificador === identificador.trim())
}

/** URL base cadastrada, só quando ela própria é um destino válido; senão vazio. */
export function urlCadastrada(sistema: Pick<Sistema, 'url_base' | 'dominios'>): string {
  const base = sistema.url_base?.trim() ?? ''
  return 'erro' in validarDestino(base, sistema) ? '' : base
}

/** Origens que `validarDestino` aceita, para orientar a edição da URL. */
export function origensPermitidas(sistema: Pick<Sistema, 'url_base' | 'dominios'>): string[] {
  const base = urlCadastrada(sistema)
  const dominios = (sistema.dominios ?? []).map(d => `https://${d.trim().toLowerCase()}`)
  return [...new Set([...(base ? [new URL(base).origin] : []), ...dominios])]
}

/** Endereços para iniciar a gravação: URL base válida (com o caminho cadastrado) e a origem dos demais domínios. Nunca inventa rota. */
export function enderecosSugeridos(sistema: Pick<Sistema, 'url_base' | 'dominios'>): string[] {
  const base = urlCadastrada(sistema)
  const origemBase = base ? new URL(base).origin : null
  const dominios = origensPermitidas(sistema).filter(origem => origem !== origemBase && 'url' in validarDestino(origem, sistema))
  return base ? [base, ...dominios] : dominios
}

export interface CampoUrl { url: string; sugerida: string }

/** Ao escolher o sistema: preenche só com endereço único e nunca troca o que a pessoa digitou. */
export function sugerirUrl(atual: CampoUrl, opcoes: string[]): CampoUrl {
  if (atual.url.trim() && (atual.url !== atual.sugerida || opcoes.includes(atual.url))) return atual
  const unica = opcoes.length === 1 ? opcoes[0] : ''
  return { url: unica, sugerida: unica }
}

/** Sistema ativo + URL cadastrada + rascunho: o que Form e Prévia precisam antes de abrir a aba. */
export function prepararAberturaTour(
  dados: Omit<DadosPedidoTour, 'sistemaId'>,
  urlTexto: string,
  sistema: Pick<Sistema, 'id' | 'url_base' | 'dominios'> | undefined,
  enviar: (corpo: Record<string, unknown>) => Promise<AutorizacaoPreviaResposta>,
): { erro: string } | Omit<PedidoAbertura, 'abrirAba'> {
  if (!sistema) return { erro: 'Selecione um sistema ativo do cadastro de Sistemas antes de abrir.' }
  const destino = validarDestino(urlTexto, sistema)
  if ('erro' in destino) return destino
  const pedido = montarPedidoTour({ ...dados, sistemaId: sistema.id })
  if ('erro' in pedido) return pedido
  return { destino, parametro: 'userpulse_autorizacao_tour', emitir: origin => enviar(pedido.corpo(origin)) }
}

export const horaValidade = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

export function avisoPreviaAberta(expiraEm: string): string {
  return `Teste aberto em nova aba (link válido até ${horaValidade(expiraEm)}); nada foi salvo. Nada é clicado nem registrado, ` +
    'e a aba não mostra conteúdo real até ser recarregada. Se recarregar, o teste fica suspenso até o fim da validade: gere um novo aqui.'
}

export function avisoGravadorAberto(expiraEm: string): string {
  return `Gravador aberto em nova aba (link válido até ${horaValidade(expiraEm)}). A gravação vale por 2 horas, com aviso 5 minutos antes; ` +
    'ao expirar, copie ou baixe os passos na própria aba antes de recarregar ou sair. Nada é registrado como uso real.'
}

const RECUSA: Record<number, string> = {
  400: 'Não foi possível autorizar. Revise o sistema, a URL e os passos.',
  401: 'Sua sessão terminou. Entre novamente.',
  403: 'Você não tem permissão para esta ação, ou o plano não permite.',
  404: 'Sistema ou jornada não encontrado, ou inativo. Atualize a página.',
  413: 'Fluxo grande demais para autorizar. Divida em Tours menores ou encurte os textos.',
}

export function mensagemErroAutorizacao(erro: unknown): string {
  if (erro instanceof HttpError && RECUSA[erro.status]) return erro.daApi ? erro.message : RECUSA[erro.status]
  return 'Não foi possível autorizar agora. Nada foi aberto; tente novamente.'
}

export interface AbaDestino {
  opener: unknown
  closed: boolean
  close: () => void
  location: { replace: (url: string) => void }
}

export interface PedidoAbertura {
  destino: { url: string; origin: string }
  parametro: ParametroAutorizacao
  abrirAba: () => AbaDestino | null
  emitir: (origin: string) => Promise<AutorizacaoPreviaResposta>
}

export type ResultadoAbertura =
  | { status: 'aberto'; expira_em: string; entrega_id?: string }
  | { status: 'erro'; mensagem: string; httpStatus?: number }
  // Clique repetido ou resposta que chegou após saída/troca de conta: nada a mostrar.
  | { status: 'ocupado' | 'descartado' }

export const ERRO_POPUP = 'O navegador bloqueou a nova aba. Permita pop-ups para o UserPulse e clique novamente.'

/** Uma abertura por vez. A aba em branco nasce no clique (síncrona) e é fechada em qualquer falha. */
export function criarAbridorAutorizado() {
  let pendente: AbaDestino | null = null
  let geracao = 0
  return {
    async abrir({ destino, parametro, abrirAba, emitir }: PedidoAbertura): Promise<ResultadoAbertura> {
      if (pendente) return { status: 'ocupado' }
      const aba = abrirAba()
      if (!aba) return { status: 'erro', mensagem: ERRO_POPUP }
      aba.opener = null
      pendente = aba
      const minha = ++geracao
      try {
        const resposta = await emitir(destino.origin)
        if (minha !== geracao) return { status: 'descartado' }
        if (resposta.origin !== destino.origin || !(Date.parse(resposta.expira_em) > Date.now())) {
          aba.close()
          return { status: 'erro', mensagem: 'A autorização recebida não vale para este destino ou já expirou. Tente novamente.' }
        }
        if (aba.closed) return { status: 'erro', mensagem: 'A nova aba foi fechada antes da autorização. Clique novamente.' }
        aba.location.replace(montarUrlAutorizada(destino.url, parametro, resposta.token))
        return { status: 'aberto', expira_em: resposta.expira_em, ...(resposta.entrega_id && { entrega_id: resposta.entrega_id }) }
      } catch (erro) {
        if (minha !== geracao) return { status: 'descartado' }
        aba.close()
        return { status: 'erro', mensagem: mensagemErroAutorizacao(erro), httpStatus: erro instanceof HttpError ? erro.status : undefined }
      } finally {
        if (minha === geracao) pendente = null
      }
    },
    /** Saída da tela, logout ou troca de conta: fecha a aba em branco e invalida a resposta em voo. */
    cancelar() {
      geracao++
      pendente?.close()
      pendente = null
    },
  }
}
