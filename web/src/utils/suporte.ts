import { HttpError } from '../services/api'
import type { CategoriaChamado, ChamadoFila, PrioridadeChamado, StatusChamado } from '../types'
import { novaChaveCriacao } from './cadastroCampanha'
import { motivoRecusa } from './erroApi'

// UX-SUP-01B — regras de tela do suporte, puras. Nada aqui grava em storage nem reenvia sozinho.
export const ASSUNTO_MAX = 120
export const TEXTO_MAX = 5_000

export const CATEGORIA_LABEL: Record<CategoriaChamado, string> = { ERRO: 'Erro', DUVIDA: 'Dúvida', SUGESTAO: 'Sugestão' }
export const STATUS_CHAMADO_LABEL: Record<StatusChamado, string> = {
  ABERTO: 'Aberto', EM_ATENDIMENTO: 'Em atendimento', AGUARDANDO_CLIENTE: 'Aguardando cliente', RESOLVIDO: 'Resolvido',
}
export const PRIORIDADE_LABEL: Record<PrioridadeChamado, string> = { BAIXA: 'Baixa', NORMAL: 'Normal', ALTA: 'Alta' }

export type FalhaEnvio = { tipo: 'recusa' | 'incerto' | 'chave' | 'edicao'; mensagem: string }

const RECUSA: Record<number, string> = {
  400: 'O envio foi recusado. Revise os dados.',
  401: 'Sua sessão expirou. Entre novamente.',
  403: 'Você não tem permissão para esta ação.',
  404: 'Chamado não encontrado.',
  413: 'Conteúdo grande demais.',
  429: 'Muitos envios em pouco tempo. Aguarde um pouco e tente novamente.',
}

export function avaliarFalhaEnvio(erro: unknown): FalhaEnvio {
  if (erro instanceof HttpError && erro.status === 409 && erro.codigo === 'CHAVE_CRIACAO_REUTILIZADA') {
    return { tipo: 'chave', mensagem: 'Um envio anterior já foi registrado. O texto atual não foi enviado.' }
  }
  if (erro instanceof HttpError && erro.status === 409 && erro.codigo === 'EDICAO_CONCORRENTE') {
    return { tipo: 'edicao', mensagem: 'O chamado mudou desde a última leitura. Confira os dados atualizados antes de tentar de novo.' }
  }
  const recusa = motivoRecusa(erro, RECUSA)
  return recusa
    ? { tipo: 'recusa', mensagem: recusa }
    : { tipo: 'incerto', mensagem: 'Não foi possível confirmar o envio. Seu texto foi mantido; tentar novamente não duplica.' }
}

export type ResultadoEnvio<T> = { ok: true; valor: T } | { ok: false; falha: FalhaEnvio }

// Um por rascunho, só em memória: a chave só é largada com sucesso ou descarte explícito. `null` = já há envio em voo.
export function criarEnvio(gerar: () => string = novaChaveCriacao) {
  let chave: string | null = null
  let ocupado = false
  return {
    async enviar<T>(fazer: (chave: string) => Promise<T>): Promise<ResultadoEnvio<T> | null> {
      if (ocupado) return null
      ocupado = true
      try {
        chave ??= gerar()
        const valor = await fazer(chave)
        chave = null
        return { ok: true, valor }
      } catch (erro) {
        return { ok: false, falha: avaliarFalhaEnvio(erro) }
      } finally {
        ocupado = false
      }
    },
    descartarChave() { chave = null },
  }
}

// Só os campos que mudaram, com o carimbo lido (CAS). `null` = nada a salvar.
export function corpoAtualizacao(chamado: ChamadoFila, status: StatusChamado, prioridade: PrioridadeChamado) {
  if (status === chamado.status && prioridade === chamado.prioridade) return null
  return {
    atualizado_em: chamado.atualizado_em,
    ...(status !== chamado.status ? { status } : {}),
    ...(prioridade !== chamado.prioridade ? { prioridade } : {}),
  }
}

export function comConsulta(caminho: string, filtros: Record<string, string | null | undefined>): string {
  const q = new URLSearchParams()
  for (const [nome, valor] of Object.entries(filtros)) if (valor) q.set(nome, valor)
  const consulta = q.toString()
  return consulta ? `${caminho}${caminho.includes('?') ? '&' : '?'}${consulta}` : caminho
}

export function anexarSemRepetir<T extends { id: string }>(atuais: T[], novos: T[]): T[] {
  const ids = new Set(atuais.map(i => i.id))
  return [...atuais, ...novos.filter(i => !ids.has(i.id))]
}

export function descreverMudanca(tipo: 'STATUS' | 'PRIORIDADE', de: string | null, para: string | null): string {
  const rotulos: Record<string, string> = tipo === 'STATUS' ? STATUS_CHAMADO_LABEL : PRIORIDADE_LABEL
  const nome = (v: string | null) => (v && rotulos[v]) || '—'
  return `${tipo === 'STATUS' ? 'Status' : 'Prioridade'}: ${nome(de)} → ${nome(para)}`
}

// Uma operação por vez no chamado aberto: mensagem, PATCH, releitura do topo e página antiga. `null` = já havia outra.
// `travarAteReler` (atendente): depois de uma escrita que pede releitura, nada novo é escrito até ela dar certo.
export function criarSincronia(
  reler: () => Promise<boolean>,
  { travarAteReler = false, aoMudar = () => {} }: { travarAteReler?: boolean; aoMudar?: () => void } = {},
) {
  let ocupado = false
  let desatualizado = false

  async function exclusivo<T>(fazer: () => Promise<T>): Promise<T | null> {
    if (ocupado) return null
    ocupado = true
    aoMudar()
    try {
      return await fazer()
    } finally {
      ocupado = false
      aoMudar()
    }
  }

  async function sincronizar(): Promise<boolean> {
    const ok = await reler().catch(() => false)
    if (ok) desatualizado = false
    return ok
  }

  return {
    get ocupado() { return ocupado },
    get desatualizado() { return desatualizado },
    ler: exclusivo,
    atualizar: () => exclusivo(sincronizar),
    // `aplicar` trata o resultado na tela antes da releitura e diz se ela é necessária.
    async escrever<T>(fazer: () => Promise<T>, aplicar: (resultado: T) => boolean): Promise<T | null> {
      if (desatualizado) return null
      return exclusivo(async () => {
        const resultado = await fazer()
        if (aplicar(resultado)) {
          desatualizado = travarAteReler
          await sincronizar()
        }
        return resultado
      })
    },
  }
}

export type Sincronia = ReturnType<typeof criarSincronia>

// Página antiga só acrescenta histórico: o chamado (e seu carimbo) continua o da última leitura do topo.
export function anexarAnteriores<C, E extends { id: string }>(
  atual: { chamado: C; eventos: E[]; proximo_cursor: string | null },
  pagina: { eventos: E[]; proximo_cursor: string | null },
) {
  return { chamado: atual.chamado, eventos: anexarSemRepetir(atual.eventos, pagina.eventos), proximo_cursor: pagina.proximo_cursor }
}

export interface CliqueLink {
  botao: number; modificado: boolean; prevenido: boolean; alvo: string; download: boolean; destino: string
}

// Clique num link do menu: 'navegador' segue o padrão, 'ficar' não repete o histórico, objeto = caminho a proteger.
export function decidirCliqueLink(clique: CliqueLink, atual: string): 'navegador' | 'ficar' | { caminho: string } {
  const aqui = new URL(atual)
  const destino = new URL(clique.destino, aqui)
  if (clique.botao !== 0 || clique.modificado || clique.prevenido || clique.download) return 'navegador'
  if ((clique.alvo && clique.alvo !== '_self') || destino.origin !== aqui.origin) return 'navegador'
  const caminho = `${destino.pathname}${destino.search}${destino.hash}`
  return caminho === `${aqui.pathname}${aqui.search}${aqui.hash}` ? 'ficar' : { caminho }
}

export const rotaComRascunho = (pathname: string) => /^\/(suporte|admin\/chamados)(\/|$)/.test(pathname)
