import { Prisma } from '@prisma/client'
import { validarRichText } from './richText'
import { erroUrlCampanha } from './validacao'

// Validação, ownership e sincronização dos itens de Campanha (destaques e conteúdos) — regras
// puras, sem banco; o controller continua responsável por buscar os ids existentes (sempre
// da campanha do tenant autenticado) e por aplicar os nested writes. Extraído de
// controllers/campanhas.ts na REF-007 (ARQ-002/M7b); corpo idêntico ao original.

// data-cy nunca vira seletor CSS arbitrário: só aceita o charset típico de
// identificadores técnicos (letras, números, -, _, :, .), começando por
// letra/número/underscore — bloqueia aspas, colchetes e espaços que
// poderiam escapar do atributo `[data-cy="..."]` montado no widget.
const DATA_CY_REGEX = /^[A-Za-z0-9_][A-Za-z0-9_\-:.]{0,199}$/

export function normalizarDataCy(valor: unknown): string {
  return typeof valor === 'string' ? valor.trim() : ''
}

export function dataCyValido(valor: string): boolean {
  return DATA_CY_REGEX.test(valor)
}

// ─── Múltiplos destaques por campanha (Fase 2 de adoção) ───────────────────
// 1 campanha destaque_elemento passa a ter N CampanhaDestaqueItem
// independentes (ex.: filtro-status, filtro-profissional, filtro-convenio),
// cada um com seu próprio data-cy/badge/título/descrição/CTA. Os campos
// legados na própria Campanha (titulo/descricao/subtitulo/data_cy/
// texto_botao/url_botao) continuam existindo — nunca removidos — mas viram
// um ESPELHO somente-leitura do primeiro item (ordem 1), atualizado sempre
// que `destaques` é reenviado: serve de fallback pra qualquer leitura antiga
// que ainda não faz join em `destaques` (dashboards, exports) e satisfaz as
// colunas NOT NULL de Campanha sem pedir o mesmo dado duas vezes no form.
export interface DestaqueItemInput {
  id?: unknown
  data_cy?: unknown
  texto_badge?: unknown
  titulo?: unknown
  descricao?: unknown
  texto_botao?: unknown
  url_botao?: unknown
  ativo?: unknown
}

// Mesmo padrão de validarPassos (tours.ts): valida a lista inteira antes de
// tocar no banco, devolve o primeiro erro encontrado (com o índice 1-based
// pra aparecer certo na UI) e a lista tipada pra quem já validou não precisar
// re-checar. `ordem` nunca vem do cliente — é sempre a posição no array (ver
// criar/atualizar), então reordenar é só reenviar a lista na nova ordem. `id`
// (quando presente) só passa por checagem de formato aqui — pertencer à
// campanha/tenant certos é responsabilidade de validarOwnershipDestaques,
// que precisa da lista de ids já existentes (indisponível nesta função pura).
export function validarDestaques(destaques: unknown): { erro: string | null; lista: DestaqueItemInput[] } {
  if (!Array.isArray(destaques) || destaques.length === 0) {
    return { erro: 'Para o formato "Destaque em elemento", adicione ao menos 1 destaque.', lista: [] }
  }
  for (const [i, itemBruto] of destaques.entries()) {
    if (!itemBruto || typeof itemBruto !== 'object' || Array.isArray(itemBruto)) {
      return { erro: `Destaque ${i + 1}: dados inválidos.`, lista: [] }
    }
    const item = itemBruto as DestaqueItemInput
    if (item.ativo !== undefined && typeof item.ativo !== 'boolean') {
      return { erro: `Destaque ${i + 1}: ativo deve ser um booleano real (true ou false).`, lista: [] }
    }
    if (item.id !== undefined && (typeof item.id !== 'string' || !item.id.trim())) {
      return { erro: `Destaque ${i + 1}: id inválido.`, lista: [] }
    }
    if (!dataCyValido(normalizarDataCy(item.data_cy))) {
      return { erro: `Destaque ${i + 1}: informe um data-cy válido do elemento alvo (letras, números, "-", "_", ":" ou ".").`, lista: [] }
    }
    if (typeof item.titulo !== 'string' || !item.titulo.trim()) {
      return { erro: `Destaque ${i + 1}: título é obrigatório.`, lista: [] }
    }
    const erroUrl = erroUrlCampanha(item.url_botao, 'cta')
    if (erroUrl) return { erro: `Destaque ${i + 1}: ${erroUrl}`, lista: [] }
  }
  return { erro: null, lista: destaques as DestaqueItemInput[] }
}

// Único ponto que decide se um `id` enviado pelo cliente pode ser usado pra
// UPDATE. `idsExistentes` sempre vem de uma consulta já escopada por
// tenant_id + campanha_id (ver `existente.destaques` em atualizar()) — então
// qualquer id fora desse conjunto pertence a outra campanha ou outro tenant e
// é rejeitado aqui, antes de qualquer escrita. Em criar() chama-se com
// idsExistentes=[] (campanha nova não tem itens prévios), o que rejeita
// automaticamente qualquer id "emprestado" enviado num payload de criação.
export function validarOwnershipDestaques(idsExistentes: string[], lista: DestaqueItemInput[]): string | null {
  const validos = new Set(idsExistentes)
  for (const [i, item] of lista.entries()) {
    if (typeof item.id === 'string' && item.id && !validos.has(item.id)) {
      return `Destaque ${i + 1}: item não pertence a esta campanha.`
    }
  }
  return null
}

// Sincronização por identidade (substitui o antigo delete+recreate total):
// item com `id` reconhecido -> UPDATE (preserva o id, só troca os campos e a
// ordem); item sem `id` -> CREATE; id que existia antes mas não veio mais na
// lista -> INATIVAÇÃO (ativo:false, nunca DELETE — preserva o histórico de
// eventos que apontam pra esse id). `ordem` é sempre a posição do item na
// lista recebida (1-based), então reordenar é só reenviar a lista na nova
// ordem mantendo os ids — nenhuma linha reordenada troca de id. Função pura:
// só decide o QUE fazer, quem chama é responsável por já ter validado
// ownership antes.
export interface SincronizacaoDestaques {
  paraCriar: Array<{ ordem: number; item: DestaqueItemInput }>
  paraAtualizar: Array<{ id: string; ordem: number; item: DestaqueItemInput }>
  idsParaRemover: string[]
}

export function sincronizarDestaques(idsExistentes: string[], novaLista: DestaqueItemInput[]): SincronizacaoDestaques {
  const idsMantidos = new Set<string>()
  const paraCriar: SincronizacaoDestaques['paraCriar'] = []
  const paraAtualizar: SincronizacaoDestaques['paraAtualizar'] = []
  novaLista.forEach((item, i) => {
    const ordem = i + 1
    const id = typeof item.id === 'string' && item.id ? item.id : null
    if (id) {
      idsMantidos.add(id)
      paraAtualizar.push({ id, ordem, item })
    } else {
      paraCriar.push({ ordem, item })
    }
  })
  const idsParaRemover = idsExistentes.filter(id => !idsMantidos.has(id))
  return { paraCriar, paraAtualizar, idsParaRemover }
}

function camposEditaveisDestaqueItem(item: DestaqueItemInput, ordem: number) {
  return {
    ordem,
    data_cy: normalizarDataCy(item.data_cy),
    texto_badge: typeof item.texto_badge === 'string' && item.texto_badge.trim() ? item.texto_badge.trim() : null,
    titulo: String(item.titulo).trim(),
    descricao: typeof item.descricao === 'string' ? item.descricao.trim() : '',
    texto_botao: typeof item.texto_botao === 'string' && item.texto_botao.trim() ? item.texto_botao.trim() : null,
    url_botao: typeof item.url_botao === 'string' && item.url_botao.trim() ? item.url_botao.trim() : null,
    ativo: item.ativo !== undefined ? item.ativo === true : true,
  }
}

// Prisma.campanhaDestaqueItem.create() nunca aceita tenant_id/campanha_id
// vindos do cliente — quem chama sempre passa o tenantId já validado
// (req.adminUser) e o campanha_id vem da própria relação aninhada
// (destaques: { create: [...] } dentro do create/update da Campanha), nunca
// de um id solto no corpo da requisição. É isso que torna impossível um item
// de outro tenant/campanha entrar aqui — não é uma checagem extra, é a
// própria forma da escrita.
export function paraCriacaoDestaqueItem(item: DestaqueItemInput, tenantId: string, ordem: number) {
  return { tenant_id: tenantId, ...camposEditaveisDestaqueItem(item, ordem) }
}

// Mesmos campos de paraCriacaoDestaqueItem, sem tenant_id (nunca muda num
// UPDATE) e sem id (o id vai no `where`, nunca no `data`, pra nunca ser
// possível uma escrita trocar o id de uma linha existente).
export function paraAtualizacaoDestaqueItem(item: DestaqueItemInput, ordem: number) {
  return camposEditaveisDestaqueItem(item, ordem)
}

// ─── Múltiplos conteúdos por campanha (Etapa 2) ────────────────────────────
// Mecanismo independente de `destaques`/CampanhaDestaqueItem acima (nunca
// misturar os dois): isto é o carrossel de conteúdo do próprio modal
// (Campanha.modo_navegacao SCROLL/SLIDES), não o destaque_elemento (badges
// sobre elementos da página). Sem backfill nesta etapa — os campos legados
// de Campanha (titulo/descricao/imagem_url/video_url/texto_botao/url_botao)
// continuam existindo e servem de fallback pra qualquer campanha que ainda
// não tenha nenhuma linha em `conteudos` (fallback fica a cargo do widget
// numa etapa futura, não desta). `ativo` não existe em CampanhaConteudoItem
// (decisão explícita da tarefa) — diferente de destaques, "remover" aqui é
// DELETE de verdade, nunca soft-delete.
const MODOS_NAVEGACAO_VALIDOS = new Set(['SCROLL', 'SLIDES'])

export function validarModoNavegacao(modo: string): string | null {
  if (!MODOS_NAVEGACAO_VALIDOS.has(modo)) {
    return `modo_navegacao inválido. Valores aceitos: ${[...MODOS_NAVEGACAO_VALIDOS].join(', ')}.`
  }
  return null
}

const CONTEUDOS_MIN = 1
const CONTEUDOS_MAX = 10

export interface ConteudoItemInput {
  id?: unknown
  titulo?: unknown
  descricao?: unknown
  descricao_rich?: unknown
  imagem_url?: unknown
  video_url?: unknown
  texto_botao?: unknown
  url_botao?: unknown
}

// Mesmo padrão de validarDestaques acima: valida a lista inteira antes de
// tocar no banco, devolve o primeiro erro encontrado (índice 1-based) e a
// lista tipada. `ordem` nunca vem do cliente — é sempre a posição no array
// (ver criar/atualizar), então reordenar é só reenviar a lista na nova
// ordem. Só é chamada quando `conteudos` de fato veio no corpo (ver
// criar()/atualizar()) — daí a regra de 1 a 10 itens valer sempre que esta
// função roda, inclusive lista vazia.
export function validarConteudos(conteudos: unknown): { erro: string | null; lista: ConteudoItemInput[] } {
  if (!Array.isArray(conteudos)) {
    return { erro: 'conteudos deve ser uma lista.', lista: [] }
  }
  if (conteudos.length < CONTEUDOS_MIN || conteudos.length > CONTEUDOS_MAX) {
    return { erro: `Uma campanha deve ter entre ${CONTEUDOS_MIN} e ${CONTEUDOS_MAX} conteúdos.`, lista: [] }
  }
  for (const [i, itemBruto] of conteudos.entries()) {
    if (!itemBruto || typeof itemBruto !== 'object' || Array.isArray(itemBruto)) {
      return { erro: `Conteúdo ${i + 1}: dados inválidos.`, lista: [] }
    }
    const item = itemBruto as ConteudoItemInput
    if (item.id !== undefined && (typeof item.id !== 'string' || !item.id.trim())) {
      return { erro: `Conteúdo ${i + 1}: id inválido.`, lista: [] }
    }
    if (typeof item.titulo !== 'string' || !item.titulo.trim()) {
      return { erro: `Conteúdo ${i + 1}: título é obrigatório.`, lista: [] }
    }
    if (item.descricao_rich !== undefined && item.descricao_rich !== null) {
      const richText = validarRichText(item.descricao_rich)
      if (richText.erro) return { erro: `Conteúdo ${i + 1}: ${richText.erro}`, lista: [] }
      item.descricao = richText.texto ?? ''
      item.descricao_rich = richText.documento
    }
    if (typeof item.descricao !== 'string' || !item.descricao.trim()) {
      return { erro: `Conteúdo ${i + 1}: descrição é obrigatória.`, lista: [] }
    }
    // Mídia opcional (mesma regra dos campos legados de Campanha, que também
    // nunca exigem imagem_url/video_url) — só imagem E vídeo juntos é que
    // nunca foi permitido.
    const temImagem = typeof item.imagem_url === 'string' && item.imagem_url.trim() !== ''
    const temVideo = typeof item.video_url === 'string' && item.video_url.trim() !== ''
    if (temImagem && temVideo) {
      return { erro: `Conteúdo ${i + 1}: informe imagem ou vídeo, nunca os dois.`, lista: [] }
    }
    const erroUrl = erroUrlCampanha(item.url_botao, 'cta') ?? erroUrlCampanha(item.video_url, 'video')
    if (erroUrl) return { erro: `Conteúdo ${i + 1}: ${erroUrl}`, lista: [] }
    // url_botao sozinha é um CTA válido (texto_botao normalizado para "Saiba
    // mais" logo abaixo) — só texto_botao sem url_botao continua inválido,
    // pois um botão sem destino não faz sentido.
    const temTextoBotao = typeof item.texto_botao === 'string' && item.texto_botao.trim() !== ''
    const temUrlBotao = typeof item.url_botao === 'string' && item.url_botao.trim() !== ''
    if (temTextoBotao && !temUrlBotao) {
      return { erro: `Conteúdo ${i + 1}: texto_botao não pode ser preenchido sem url_botao.`, lista: [] }
    }
    if (temUrlBotao && !temTextoBotao) {
      item.texto_botao = 'Saiba mais'
    }
  }
  return { erro: null, lista: conteudos as ConteudoItemInput[] }
}

// Mesmo raciocínio de validarOwnershipDestaques acima — idsExistentes sempre
// vem de uma consulta já escopada por tenant_id + campanha_id.
export function validarOwnershipConteudos(idsExistentes: string[], lista: ConteudoItemInput[]): string | null {
  const validos = new Set(idsExistentes)
  for (const [i, item] of lista.entries()) {
    if (typeof item.id === 'string' && item.id && !validos.has(item.id)) {
      return `Conteúdo ${i + 1}: item não pertence a esta campanha.`
    }
  }
  return null
}

// Mesmo raciocínio de sincronizarDestaques acima (sincronização por
// identidade, nunca delete+recreate total) — só muda o que acontece com
// idsParaRemover: sem `ativo` em CampanhaConteudoItem, o caller (atualizar())
// usa DELETE de verdade em vez de marcar ativo:false.
export interface SincronizacaoConteudos {
  paraCriar: Array<{ ordem: number; item: ConteudoItemInput }>
  paraAtualizar: Array<{ id: string; ordem: number; item: ConteudoItemInput }>
  idsParaRemover: string[]
}

export function sincronizarConteudos(idsExistentes: string[], novaLista: ConteudoItemInput[]): SincronizacaoConteudos {
  const idsMantidos = new Set<string>()
  const paraCriar: SincronizacaoConteudos['paraCriar'] = []
  const paraAtualizar: SincronizacaoConteudos['paraAtualizar'] = []
  novaLista.forEach((item, i) => {
    const ordem = i + 1
    const id = typeof item.id === 'string' && item.id ? item.id : null
    if (id) {
      idsMantidos.add(id)
      paraAtualizar.push({ id, ordem, item })
    } else {
      paraCriar.push({ ordem, item })
    }
  })
  const idsParaRemover = idsExistentes.filter(id => !idsMantidos.has(id))
  return { paraCriar, paraAtualizar, idsParaRemover }
}

function camposEditaveisConteudoItem(item: ConteudoItemInput, ordem: number) {
  return {
    ordem,
    titulo: String(item.titulo).trim(),
    descricao: typeof item.descricao === 'string' ? item.descricao.trim() : '',
    ...(item.descricao_rich !== undefined && {
      descricao_rich: item.descricao_rich === null ? Prisma.DbNull : item.descricao_rich as Prisma.InputJsonValue,
    }),
    imagem_url: typeof item.imagem_url === 'string' && item.imagem_url.trim() ? item.imagem_url.trim() : null,
    video_url: typeof item.video_url === 'string' && item.video_url.trim() ? item.video_url.trim() : null,
    texto_botao: typeof item.texto_botao === 'string' && item.texto_botao.trim() ? item.texto_botao.trim() : null,
    url_botao: typeof item.url_botao === 'string' && item.url_botao.trim() ? item.url_botao.trim() : null,
  }
}

// Mesmo raciocínio de paraCriacaoDestaqueItem acima — nunca aceita tenant_id/
// campanha_id vindos do cliente.
export function paraCriacaoConteudoItem(item: ConteudoItemInput, tenantId: string, ordem: number) {
  return { tenant_id: tenantId, ...camposEditaveisConteudoItem(item, ordem) }
}

export function paraAtualizacaoConteudoItem(item: ConteudoItemInput, ordem: number) {
  return camposEditaveisConteudoItem(item, ordem)
}
