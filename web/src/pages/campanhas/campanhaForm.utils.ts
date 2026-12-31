import type { Campanha, CategoriaNps, ObservacaoCategoriaConfig, ObservacaoCategorias, StatusCampanha } from '../../types'
import type { RichTextDocument } from '../../components/richText/types'
import { TELA_PADRAO } from '../../utils/snippetIntegracao'

// Lógica pura (sem React/JSX) do formulário canônico de campanhas — hidratação
// (GET Campanha -> FormState), geração de payload (FormState -> POST/PUT) e
// resolução do tipo de destino selecionado no dock. Extraída de Index.tsx
// pra poder ser testada com node:test sem precisar montar componentes.
//
// Regra central (compat com campanhas antigas criadas pelo Form.tsx
// legado): carregar uma campanha existente e salvar SEM alterar nada nunca
// pode zerar/resetar um campo que já tinha um valor válido — ver
// campanhaForm.test.ts, principalmente o teste de round-trip.

// Múltiplos destaques por campanha (Fase 2) — 1 campanha destaque_elemento
// passa a ter N itens independentes (ex.: filtro-status, filtro-profissional,
// filtro-convenio), cada um com seu próprio data-cy/badge/título/descrição/
// CTA. Espelha CampanhaDestaqueItem (server/prisma/schema.prisma) sem
// tenant_id/campanha_id (ordem é a posição no array). `id` é opcional e só
// existe pra um item já salvo (vindo de `c.destaques` na carga da edição) —
// preservá-lo no payload de update é o que permite o backend fazer
// sincronização por identidade (UPDATE em vez de delete+recreate), mantendo
// o id estável pro estado "Até interagir" e tracking futuro. Item novo
// (adicionado no form) nunca tem `id` -> backend trata como CREATE.
export interface DestaqueFormItem {
  id?: string
  // Identidade transitória da UI para itens ainda não persistidos. Não faz
  // parte do payload; só evita remontar o card quando o objeto é copiado ao
  // editar um campo.
  chave_local?: string
  data_cy: string
  texto_badge: string
  titulo: string
  descricao: string
  cta_habilitado: boolean
  texto_botao: string
  url_botao: string
}

// Etapa 7 — múltiplos conteúdos por campanha (carrossel SCROLL/SLIDES do
// próprio modal, ver web/public/widget.js conteudoResolverItens/Render*).
// Mecanismo independente de DestaqueFormItem acima (destaque_elemento nunca
// usa isto, e vice-versa) — espelha CampanhaConteudoItem (server/prisma/
// schema.prisma) sem tenant_id/campanha_id (ordem é a posição no array).
// Mesmo raciocínio de `id`/`chave_local` de DestaqueFormItem: item já salvo
// preserva `id` (permite o backend fazer UPDATE por identidade em vez de
// delete+recreate); item novo (adicionado no form) nunca tem `id` -> CREATE.
export interface ConteudoFormItem {
  id?: string
  chave_local?: string
  titulo: string
  descricao: string
  descricao_rich: RichTextDocument | null
  // Mutuamente exclusivos (nunca os dois preenchidos ao mesmo tempo — mesma
  // regra de validarConteudos no backend). A UI edita os dois através de um
  // único campo de link (ver aplicarLinkMidiaConteudo em CampanhaForm.tsx),
  // que decide qual dos dois preencher a partir de pareceUrlVideo — mesmo
  // padrão já usado pelo campo de mídia único (aplicarLinkMidia).
  imagem_url: string
  video_url: string
  cta_habilitado: boolean
  texto_botao: string
  url_botao: string
}

export const MODOS_NAVEGACAO_CONTEUDO = ['SCROLL', 'SLIDES'] as const
export type ModoNavegacaoConteudo = typeof MODOS_NAVEGACAO_CONTEUDO[number]

// `status` de propósito NÃO é um campo de FormState (Fase 2 dos 3 status) —
// o builder nunca decide status por um checkbox solto: criação sempre nasce
// RASCUNHO (decidido só pelo backend, ver criar() em
// server/src/controllers/campanhas.ts) e "Salvar alterações" preserva o
// status atual (nenhuma chave `status` no payload = backend não mexe nele).
// Publicar/desativar/reativar são ações explícitas à parte (ver
// CampanhaFormIndex/CampanhasIndex.tsx), nunca um campo deste formulário.
export interface FormState {
  nome_interno: string
  titulo: string
  // Eyebrow do modal; reutilizado como texto do badge quando
  // modo_exibicao === FORMATO_DESTAQUE_ELEMENTO (ver CampoDock "Texto do
  // badge" na aba Exibição).
  subtitulo: string
  descricao: string
  descricao_rich: RichTextDocument | null
  tipo: string
  sistema: string
  tela: string
  imagem_url: string
  video_url: string
  icone_url: string
  texto_botao: string
  url_botao: string
  feedback_habilitado: boolean
  modo_exibicao: string
  gatilho: string
  evento: string
  modo_identificacao: string
  data_cy: string
  url_contem: string
  atraso_ms: string
  mostrar_uma_vez: boolean
  prioridade: string
  ordem: string
  // Valor persistido cru (ISO da API) — mantido só como fonte da hidratação
  // dos campos de UI abaixo e do round-trip; o payload é montado a partir de
  // modo_inicio/modo_fim + os pares (data, hora). Ver hidratarFormState /
  // montarPayloadCampanha.
  data_inicio: string
  data_fim: string
  // Etapa 2 — vigência como "modo + (data, hora)" na UI. modo_inicio
  // 'imediato' => data_inicio: null no payload; 'agendado' => combina os
  // pares. modo_fim 'sem_data' => data_fim: null; 'em_data' => combina.
  // Independentes: uma escolha não obriga a outra.
  modo_inicio: ModoInicioVigencia
  modo_fim: ModoFimVigencia
  data_inicio_data: string
  data_inicio_hora: string
  data_fim_data: string
  data_fim_hora: string
  pergunta_feedback: string
  observacao_obrigatoria: boolean
  // NPS: quando true, o campo de observação é configurado por categoria da
  // nota (promotor/neutro/detrator). false => payload manda
  // observacao_categorias: null => comportamento legado.
  observacao_por_categoria: boolean
  // Sempre com as 3 categorias no form (a UI mostra as 3); só vira payload
  // quando observacao_por_categoria === true.
  observacao_categorias: Record<CategoriaNps, ObservacaoCategoriaConfig>
  exige_confirmacao_leitura: boolean
  permitir_fechar_modal: boolean
  intervalo_reexibicao_dias: string
  politica_reexibicao: string
  reexibir_apos_dias: string
  encerrar_apos_evento: boolean
  evento_conclusao: string
  cta_habilitado: boolean
  segmentar_cliente_ids: string[]
  segmentar_unidade_ids: string[]
  segmentar_perfis: string[]
  segmentar_usuario_tipos: string[]
  segmentar_estados: string[]
  // Hostnames puros — independente do modo cliente/perfil (ver
  // ModoSegmentacao abaixo): domínio é outro eixo de segmentação, não faz
  // parte dessa lente de UI. Sempre visível/editável no form.
  segmentar_dominios: string[]
  // Só usado/relevante quando modo_exibicao === FORMATO_DESTAQUE_ELEMENTO.
  // Substitui os campos únicos (subtitulo/titulo/descricao/texto_botao/
  // url_botao/data_cy) como fonte de verdade pra ESTE formato — eles
  // continuam existindo no schema/payload como espelho do primeiro item (ver
  // montarPayloadCampanha e o comentário em server/src/controllers/campanhas.ts).
  destaques: DestaqueFormItem[]
  // Etapa 7 — relevantes só fora de FORMATO_DESTAQUE_ELEMENTO (destaque_
  // elemento nunca usa carrossel de conteúdo). Campos legados acima
  // (titulo/descricao/imagem_url/video_url/texto_botao/url_botao) nunca são
  // apagados/sobrescritos por causa de `conteudos` — as duas estruturas são
  // independentes no payload (ver montarPayloadCampanha); o widget é quem
  // decide qual usar (conteudos[] tem prioridade, campos legados são só
  // fallback — ver conteudoResolverItens em widget.js).
  modo_navegacao: ModoNavegacaoConteudo
  conteudos: ConteudoFormItem[]
  // Telas/URLs ADICIONAIS onde a campanha também deve aparecer (OR com o
  // destino principal acima — modo_identificacao/tela/data_cy/url_contem).
  // A "regra base" (ordem 0) continua vindo dos campos principais; aqui só
  // ficam as extras. Campanha antiga (1 tela) => lista vazia => payload com
  // 1 regra só => comportamento idêntico ao de antes.
  regras_extra: RegraExtraForm[]
}

export type ModoRegraExtra = 'sistema_tela' | 'data_cy' | 'url_contem'

export interface RegraExtraForm {
  modo_identificacao: ModoRegraExtra
  tela: string
  url_contem: string
  data_cy: string
}

export const regraExtraVazia: RegraExtraForm = { modo_identificacao: 'sistema_tela', tela: '', url_contem: '', data_cy: '' }

export type FormatoExibicao = 'modal_automatica' | 'destaque_elemento'
export const FORMATO_DESTAQUE_ELEMENTO: FormatoExibicao = 'destaque_elemento'

export const TIPOS_CAMPANHA = ['comunicado', 'melhoria', 'pesquisa']

export const CATEGORIAS_NPS: readonly CategoriaNps[] = ['promotor', 'neutro', 'detrator']
export const CATEGORIA_NPS_LABEL: Record<CategoriaNps, string> = {
  promotor: 'Promotores (9–10)',
  neutro: 'Neutros (7–8)',
  detrator: 'Detratores (0–6)',
}
const observacaoCategoriaPadrao = (): ObservacaoCategoriaConfig => ({ habilitado: true, mensagem: '' })
export const observacaoCategoriasFormPadrao = (): Record<CategoriaNps, ObservacaoCategoriaConfig> => ({
  promotor: observacaoCategoriaPadrao(),
  neutro: observacaoCategoriaPadrao(),
  detrator: observacaoCategoriaPadrao(),
})

export function hidratarObservacaoCategorias(
  cfg: ObservacaoCategorias | null | undefined,
): Record<CategoriaNps, ObservacaoCategoriaConfig> {
  const base = observacaoCategoriasFormPadrao()
  if (!cfg) return base
  for (const cat of CATEGORIAS_NPS) {
    const v = cfg[cat]
    if (v) base[cat] = { habilitado: v.habilitado !== false, mensagem: typeof v.mensagem === 'string' ? v.mensagem : '' }
  }
  return base
}

export function categoriaDaNota(nota: number): CategoriaNps {
  if (nota >= 9) return 'promotor'
  if (nota >= 7) return 'neutro'
  return 'detrator'
}

// Espelha resolverObservacaoNps do widget.js — usado pelos previews do form.
// { legado, visivel, mensagem }: legado=true => comportamento atual; sem nota
// (com config) => visivel=false (aguardando a nota).
export function resolverObservacaoCategoria(
  cfg: ObservacaoCategorias | null | undefined,
  nota: number | null | undefined,
): { legado: boolean; visivel: boolean; mensagem: string | null } {
  if (!cfg) return { legado: true, visivel: true, mensagem: null }
  if (nota === null || nota === undefined) return { legado: false, visivel: false, mensagem: null }
  const cat = cfg[categoriaDaNota(nota)]
  if (!cat) return { legado: true, visivel: true, mensagem: null }
  if (cat.habilitado === false) return { legado: false, visivel: false, mensagem: null }
  return { legado: false, visivel: true, mensagem: cat.mensagem.trim() ? cat.mensagem : null }
}

export const formInicial: FormState = {
  nome_interno: '',
  titulo: 'Novidade no produto',
  subtitulo: 'Atualização importante',
  descricao: 'Conte para o usuário o que mudou, por que isso importa e qual é o próximo passo.',
  descricao_rich: null,
  tipo: 'comunicado',
  sistema: '',
  tela: '',
  imagem_url: '',
  video_url: '',
  icone_url: '',
  texto_botao: 'Saiba mais',
  url_botao: '',
  feedback_habilitado: true,
  modo_exibicao: 'modal_automatica',
  gatilho: 'ao_abrir_tela',
  evento: '',
  modo_identificacao: 'sistema_tela',
  data_cy: '',
  url_contem: '',
  atraso_ms: '800',
  mostrar_uma_vez: true,
  prioridade: '0',
  ordem: '1',
  data_inicio: '',
  data_fim: '',
  modo_inicio: 'imediato',
  modo_fim: 'sem_data',
  data_inicio_data: '',
  data_inicio_hora: '',
  data_fim_data: '',
  data_fim_hora: '',
  pergunta_feedback: '',
  observacao_obrigatoria: false,
  observacao_por_categoria: false,
  observacao_categorias: observacaoCategoriasFormPadrao(),
  exige_confirmacao_leitura: false,
  permitir_fechar_modal: true,
  intervalo_reexibicao_dias: '',
  politica_reexibicao: 'uma_vez_apos_visualizacao',
  reexibir_apos_dias: '',
  encerrar_apos_evento: false,
  evento_conclusao: '',
  // Campanha nova nasce sem botão: ele só existe quando o usuário adiciona.
  // O texto fica pronto pra quando isso acontecer (desligado, vai como null).
  cta_habilitado: false,
  segmentar_cliente_ids: [],
  segmentar_unidade_ids: [],
  segmentar_perfis: [],
  segmentar_usuario_tipos: [],
  segmentar_estados: [],
  segmentar_dominios: [],
  destaques: [],
  modo_navegacao: 'SCROLL',
  // Sempre nasce com 1 item (regra de mínimo 1 conteúdo) — seedado a partir
  // dos próprios campos legados acima, mesmo raciocínio do backfill de
  // hidratarFormState abaixo pra campanha existente sem `conteudos`.
  conteudos: [{
    titulo: 'Novidade no produto',
    descricao: 'Conte para o usuário o que mudou, por que isso importa e qual é o próximo passo.',
    descricao_rich: null,
    imagem_url: '',
    video_url: '',
    cta_habilitado: false,
    texto_botao: 'Saiba mais',
    url_botao: '',
  }],
  regras_extra: [],
}

// SEC-CTA-01 — mesma regra de urlCampanhaSegura (server/src/lib/validacao.ts) e de widget.js.
export type TipoUrlCampanha = 'cta' | 'video'

export function urlCampanhaSegura(valor: string | null | undefined, tipo: TipoUrlCampanha): boolean {
  if (typeof valor !== 'string' || /[\u0000-\u001f\u007f-\u009f\\]/.test(valor)) return false
  const v = valor.trim()
  if (!v) return false
  try {
    const u = new URL(v, 'https://base.invalid')
    if (u.protocol === 'http:' || u.protocol === 'https:') return !u.username && !u.password
    return tipo === 'cta' && (u.protocol === 'mailto:' || u.protocol === 'tel:')
  } catch { return false }
}

// Preenchido e não permitido (vazio não é inválido; só controles também contam como preenchido).
export function urlCampanhaInvalida(valor: string | null | undefined, tipo: TipoUrlCampanha): boolean {
  if (!valor || (!valor.trim() && !/[\u0000-\u001f\u007f-\u009f]/.test(valor))) return false
  return !urlCampanhaSegura(valor, tipo)
}

// Checado no valor digitado, antes de montarPayloadCampanha normalizar. `indice` = conteúdo a focar.
export function validarUrlsForm(
  form: Pick<FormState, 'modo_exibicao' | 'conteudos' | 'destaques'>,
): { indice: number | null; mensagem: string } | null {
  const cta = 'link do botão inválido. Use http(s)://, mailto:, tel: ou um caminho relativo, sem usuário e senha.'
  if (form.modo_exibicao === FORMATO_DESTAQUE_ELEMENTO) {
    const i = form.destaques.findIndex(item => item.cta_habilitado && urlCampanhaInvalida(item.url_botao, 'cta'))
    return i < 0 ? null : { indice: null, mensagem: `Destaque ${i + 1}: ${cta}` }
  }
  for (const [indice, item] of form.conteudos.entries()) {
    const onde = `Conteúdo ${indice + 1}: `
    if (urlCampanhaInvalida(item.video_url, 'video')) {
      return { indice, mensagem: `${onde}link de vídeo inválido. Use http(s):// ou um caminho relativo.` }
    }
    if (item.cta_habilitado && urlCampanhaInvalida(item.url_botao, 'cta')) return { indice, mensagem: `${onde}${cta}` }
  }
  return null
}

// Botão adicionado sem destino, checado antes do envio. No modal o backend recusa
// texto sem link (validarConteudos) e, sem os dois, o botão sumiria sem aviso.
// Destaque em elemento fica de fora: o backend aceita botão sem link e o widget só
// não o desenha. O formato do link é checado à parte (validarUrlsForm).
export function validarCtaForm(
  form: Pick<FormState, 'modo_exibicao' | 'conteudos'>,
): { indice: number; mensagem: string } | null {
  if (form.modo_exibicao === FORMATO_DESTAQUE_ELEMENTO) return null
  const indice = form.conteudos.findIndex(item => item.cta_habilitado && !item.url_botao.trim())
  if (indice < 0) return null
  const onde = form.conteudos.length > 1 ? `Conteúdo ${indice + 1}: ` : ''
  return { indice, mensagem: `${onde}informe o link de destino do botão ou remova o botão.` }
}

// Nome interno em branco numa campanha nova: usa o título que o usuário escreveu (nunca o de exemplo).
export function resolverNomeInterno(form: Pick<FormState, 'nome_interno' | 'titulo' | 'modo_exibicao' | 'destaques'>): string {
  if (form.nome_interno.trim()) return form.nome_interno
  const titulo = (form.modo_exibicao === FORMATO_DESTAQUE_ELEMENTO ? form.destaques[0]?.titulo ?? '' : form.titulo).trim()
  return titulo === formInicial.titulo ? '' : titulo
}

// Alterações não salvas: compara o form com a base carregada/salva. Sem base
// (carregando ou erro de carga) não há o que acusar.
export function formDivergeDaBase(form: FormState, base: FormState | null): boolean {
  return base !== null && JSON.stringify(form) !== JSON.stringify(base)
}

// Preenchimento automático do sistema padrão — aplicado ao form e à base, pra
// não contar como alteração e nunca sobrescrever um sistema já escolhido.
export function preencherSistemaPadrao(form: FormState, sistema: string): FormState {
  return form.sistema.trim() ? form : { ...form, sistema }
}

type DestinoForm = Pick<FormState, 'sistema' | 'modo_identificacao' | 'tela' | 'url_contem' | 'data_cy'>

// O destino preenchido é só de outro sistema no catálogo? Sistemas diferentes
// podem repetir o mesmo destino, então a ordem dos itens não pode decidir.
// Destino fora do catálogo (digitado à mão) não é considerado de outro sistema.
// O destino idêntico ao salvo nunca é: o catálogo só traz telas ativas, e a do
// próprio sistema pode estar inativa.
export function destinoPertenceAOutroSistema(
  form: DestinoForm,
  catalogo: Array<{ sistema: string; modo_identificacao: string; tela?: string | null; url_contem?: string | null; data_cy?: string | null }>,
  salvo?: DestinoForm | null
): boolean {
  if (salvo &&
    form.sistema === salvo.sistema &&
    form.modo_identificacao === salvo.modo_identificacao &&
    form.tela === salvo.tela &&
    form.url_contem === salvo.url_contem &&
    form.data_cy === salvo.data_cy
  ) return false
  const sistema = form.sistema.trim()
  if (!sistema) return false
  const correspondentes = catalogo.filter(item =>
    item.modo_identificacao === form.modo_identificacao &&
    (item.tela ?? '') === form.tela &&
    (item.url_contem ?? '') === form.url_contem &&
    (item.data_cy ?? '') === form.data_cy
  )
  return correspondentes.length > 0 && !correspondentes.some(item => item.sistema === sistema)
}

export type StatusCatalogoTelas = 'carregando' | 'carregado' | 'erro'

// Tela preenchida que o seletor não consegue mostrar. Com o catálogo em falha
// não dá pra afirmar que ela está inativa; carregando, ainda não há o que dizer.
export function avisoTelaForaDoCatalogo(
  form: Pick<FormState, 'modo_identificacao' | 'tela'>,
  temTelaCorrespondente: boolean,
  status: StatusCatalogoTelas
): 'fora_do_catalogo' | 'catalogo_indisponivel' | null {
  if (form.modo_identificacao !== 'sistema_tela' || !form.tela || temTelaCorrespondente || status === 'carregando') return null
  return status === 'erro' ? 'catalogo_indisponivel' : 'fora_do_catalogo'
}

export function normalizarUrl(valor: string): string {
  const trimmed = valor.trim()
  if (!trimmed) return ''
  try {
    return new URL(trimmed).toString()
  } catch {
    return trimmed
  }
}

export function normalizarUrlContem(valor: string): string {
  const trimmed = valor.trim()
  if (!trimmed) return ''
  try {
    return new URL(trimmed).pathname
  } catch {
    return trimmed
  }
}

export function extrairYouTubeId(url: URL): string | null {
  if (url.hostname.includes('youtu.be')) return url.pathname.split('/').filter(Boolean)[0] ?? null
  if (url.hostname.includes('youtube.com')) {
    if (url.pathname.startsWith('/shorts/')) return url.pathname.split('/').filter(Boolean)[1] ?? null
    if (url.pathname.startsWith('/embed/')) return url.pathname.split('/').filter(Boolean)[1] ?? null
    return url.searchParams.get('v')
  }
  return null
}

export function converterVideoEmbed(valor: string): string {
  const trimmed = valor.trim()
  if (!trimmed) return ''
  try {
    const url = new URL(trimmed)
    const youtubeId = extrairYouTubeId(url)
    if (youtubeId) return `https://www.youtube.com/embed/${youtubeId}`
    if (url.hostname.includes('vimeo.com')) {
      const id = url.pathname.split('/').filter(Boolean).pop()
      if (id && /^\d+$/.test(id)) return `https://player.vimeo.com/video/${id}`
    }
    if (url.hostname.includes('loom.com') && url.pathname.includes('/share/')) {
      return url.toString().replace('/share/', '/embed/')
    }
    return url.toString()
  } catch {
    return trimmed
  }
}

export function pareceUrlVideo(valor: string): boolean {
  const trimmed = valor.trim()
  if (!trimmed) return false
  try {
    const url = new URL(trimmed)
    return Boolean(extrairYouTubeId(url)) || url.hostname.includes('vimeo.com') || url.hostname.includes('loom.com')
  } catch {
    return false
  }
}

// ─── Google Drive: link de compartilhamento -> URL exibível em <img> ────────
// O cliente costuma colar o link "de compartilhamento" do Drive
// (drive.google.com/file/d/<ID>/view, /open?id=<ID>, /uc?id=<ID>), que aponta
// pra uma PÁGINA HTML — nunca renderiza dentro de um <img>. extrairDriveFileId
// reconhece esses formatos e normalizarImagemUrl converte pra
// https://drive.google.com/thumbnail?id=<ID>&sz=w1600, que devolve os bytes da
// imagem direto (Content-Type image/*), respeita o compartilhamento "Qualquer
// pessoa com o link" e NÃO passa pela tela intersticial de "não foi possível
// verificar vírus" que o uc?export=view às vezes retorna. Arquivo PRIVADO
// continua sem aparecer (o Drive responde login/403) — nunca burlamos
// permissão. Só drive.google.com; qualquer outra URL segue pelo normalizarUrl
// de sempre (passthrough seguro). Idempotente: rodar de novo sobre a própria
// saída (?id=<ID>) devolve a mesma coisa — por isso pode ser aplicada tanto
// na montagem do payload (persistência) quanto no render dos previews sem
// divergir. É a MESMA regra usada pelo widget real, que recebe o
// imagem_url já normalizado no payload (mesmo padrão de converterVideoEmbed).
const DRIVE_FILE_ID_REGEX = /^[A-Za-z0-9_-]{10,}$/

export function extrairDriveFileId(valor: string): string | null {
  const trimmed = valor.trim()
  if (!trimmed) return null
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  if (host !== 'drive.google.com') return null
  // /file/d/<ID>/view  |  /file/d/<ID>/preview  |  /file/d/<ID>/edit  ...
  const doPath = url.pathname.match(/\/file\/d\/([^/]+)/)
  if (doPath && DRIVE_FILE_ID_REGEX.test(doPath[1])) return doPath[1]
  // /open?id=<ID>  |  /uc?id=<ID>  |  /uc?export=view&id=<ID>  |  /thumbnail?id=<ID>
  const idParam = url.searchParams.get('id')
  if (idParam && DRIVE_FILE_ID_REGEX.test(idParam)) return idParam
  return null
}

export function normalizarImagemUrl(valor: string): string {
  const driveId = extrairDriveFileId(valor)
  if (driveId) return `https://drive.google.com/thumbnail?id=${driveId}&sz=w1600`
  return normalizarUrl(valor)
}

// ─── Destino ────────────────────────────────────────────────────────────
// 4 formas de identificar quando/onde a campanha aparece. 'url' é a 4ª
// opção (campo desta rodada) — campanhas antigas criadas pelo Form.tsx
// legado podem ter modo_identificacao='url_contem' (destino por caminho de
// URL), formato que o fluxo anterior não representava até agora: sem esse
// case, `resolverTipoDestino` caía no fallback 'tela', escondendo o
// url_contem configurado e arriscando perdê-lo caso o usuário mexesse na
// seção Destino (ver DockLateral em Index.tsx).
export type TipoDestino = 'tela' | 'data_cy' | 'url' | 'acao'

export function resolverTipoDestino(form: Pick<FormState, 'gatilho' | 'modo_identificacao'>): TipoDestino {
  if (form.gatilho === 'apos_evento') return 'acao'
  if (form.modo_identificacao === 'data_cy') return 'data_cy'
  if (form.modo_identificacao === 'url_contem') return 'url'
  return 'tela'
}

// ─── Segmentação ────────────────────────────────────────────────────────
// 'modo' não existe como campo persistido — é só uma lente da UI sobre os 5
// arrays de segmentar_* que o backend de fato guarda (ver FormState). Fica
// aqui (e não como useState hardcoded no componente) porque precisa ser
// derivado do FormState já hidratado sempre que uma campanha é carregada
// pra edição: sem isso, o seletor volta pro default 'todos' mesmo quando os
// IDs de cliente/perfil já estão salvos e presentes no form (bug de
// hidratação — ver campanhaForm.test.ts).
export type ModoSegmentacao = 'todos' | 'cliente' | 'perfil' | 'combinada'

export function resolverModoSegmentacao(form: Pick<FormState,
  'segmentar_cliente_ids' | 'segmentar_unidade_ids' | 'segmentar_perfis' | 'segmentar_usuario_tipos' | 'segmentar_estados'
>): ModoSegmentacao {
  const temCliente = form.segmentar_cliente_ids.length > 0 || form.segmentar_unidade_ids.length > 0
  const temPerfil = form.segmentar_perfis.length > 0 || form.segmentar_usuario_tipos.length > 0 || form.segmentar_estados.length > 0

  if (temCliente && temPerfil) return 'combinada'
  if (temCliente) return 'cliente'
  if (temPerfil) return 'perfil'
  return 'todos'
}

// ─── Vigência (Etapa 2 — agendamento/período) ──────────────────────────────
// data_inicio e data_fim continuam OPCIONAIS e INDEPENDENTES no backend. Na
// UI viram 2 pares "modo + (data, hora)": ausência de data_inicio = "Ao
// publicar"; presença = "Em uma data e horário". Idem pro fim: ausência =
// "Sem data final". Estes helpers são puros (sem React/import.meta) pra
// serem testáveis com node:test, mesmo motivo de resolverModoSegmentacao.
// A validação de ordem (início < fim) NÃO acontece aqui — é do backend
// (validarPeriodoVigencia em server/src/controllers/campanhas.ts).
export type ModoInicioVigencia = 'imediato' | 'agendado'
export type ModoFimVigencia = 'sem_data' | 'em_data'

export function resolverModoInicio(dataInicio: string | null | undefined): ModoInicioVigencia {
  return dataInicio ? 'agendado' : 'imediato'
}

export function resolverModoFim(dataFim: string | null | undefined): ModoFimVigencia {
  return dataFim ? 'em_data' : 'sem_data'
}

// Separa o valor persistido (ISO da API, ex.: "2026-05-01T12:30:00.000Z", ou
// valor date-only legado "2026-05-01") nos campos data/hora que os inputs do
// formulário usam, no relógio de parede de America/Sao_Paulo.
// - vazio/null -> { '', '' }
// - date-only (sem parte de hora) -> mantém a data literal, hora vazia (não
//   converte fuso: converter "2026-05-01" pra SP jogaria pro dia anterior).
// - ISO com hora -> converte o instante pro wall-clock de São Paulo.
// combinarDataHoraISO faz o caminho de volta com offset -03:00, preservando o
// mesmo instante.
export function separarDataHora(iso: string | null | undefined): { data: string; hora: string } {
  if (!iso) return { data: '', hora: '' }
  const bruto = String(iso).trim()
  if (!bruto) return { data: '', hora: '' }
  if (/^\d{4}-\d{2}-\d{2}$/.test(bruto)) return { data: bruto, hora: '' }
  const d = new Date(bruto)
  if (Number.isNaN(d.getTime())) return { data: '', hora: '' }
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).reduce<Record<string, string>>((acc, p) => {
    acc[p.type] = p.value
    return acc
  }, {})
  return {
    data: `${partes.year}-${partes.month}-${partes.day}`,
    hora: `${partes.hour}:${partes.minute}`,
  }
}

// Combina os campos data (YYYY-MM-DD) + hora (HH:MM) do formulário num ISO
// com offset EXPLÍCITO de America/Sao_Paulo. O Brasil aboliu o horário de
// verão em 2019, então SP é UTC-03:00 o ano inteiro — offset fixo, sem
// depender do timezone do navegador. Sem data -> '' (o caller manda null).
// Hora vazia -> meia-noite ("00:00").
export function combinarDataHoraISO(data: string, hora: string): string {
  const d = (data ?? '').trim()
  if (!d) return ''
  const h = (hora ?? '').trim() || '00:00'
  return `${d}T${h}:00-03:00`
}

// ─── Hidratação: Campanha (API) -> FormState ───────────────────────────────
// Espelha 1:1 os campos de Campanha (web/src/types.ts) — qualquer campo
// existente no backend que não tenha um `?? valorPadrao` aqui e não seja
// atribuído direto é um campo que se perde silenciosamente ao editar uma
// campanha antiga (ver campanhaForm.test.ts, round-trip).
export function hidratarFormState(c: Campanha): FormState {
  return {
    nome_interno: c.nome_interno,
    titulo: c.titulo,
    subtitulo: c.subtitulo ?? '',
    descricao: c.descricao,
    descricao_rich: c.descricao_rich ?? null,
    tipo: c.tipo,
    sistema: c.sistema,
    tela: c.tela ?? '',
    imagem_url: c.imagem_url ?? '',
    video_url: c.video_url ?? '',
    icone_url: c.icone_url ?? '',
    texto_botao: c.texto_botao ?? '',
    url_botao: c.url_botao ?? '',
    feedback_habilitado: c.feedback_habilitado,
    modo_exibicao: c.modo_exibicao,
    gatilho: c.gatilho,
    evento: c.evento ?? '',
    modo_identificacao: c.modo_identificacao,
    data_cy: c.data_cy ?? '',
    url_contem: c.url_contem ?? '',
    atraso_ms: String(c.atraso_ms),
    mostrar_uma_vez: c.mostrar_uma_vez,
    prioridade: String(c.prioridade),
    ordem: String(c.ordem),
    data_inicio: c.data_inicio ?? '',
    data_fim: c.data_fim ?? '',
    // Etapa 2 — sem datas => imediato + sem_data; com datas => modo + par
    // (data, hora) separados no wall-clock de São Paulo. Campanha antiga sem
    // datas cai no default (imediato/sem_data, campos vazios), preservando o
    // comportamento atual.
    modo_inicio: resolverModoInicio(c.data_inicio),
    modo_fim: resolverModoFim(c.data_fim),
    data_inicio_data: separarDataHora(c.data_inicio).data,
    data_inicio_hora: separarDataHora(c.data_inicio).hora,
    data_fim_data: separarDataHora(c.data_fim).data,
    data_fim_hora: separarDataHora(c.data_fim).hora,
    pergunta_feedback: c.pergunta_feedback ?? '',
    observacao_obrigatoria: c.observacao_obrigatoria,
    // null (legado) => toggle off + defaults; objeto => toggle on, cada
    // categoria ausente cai no default { habilitado: true, mensagem: '' }.
    observacao_por_categoria: c.observacao_categorias != null,
    observacao_categorias: hidratarObservacaoCategorias(c.observacao_categorias),
    exige_confirmacao_leitura: c.exige_confirmacao_leitura,
    permitir_fechar_modal: c.permitir_fechar_modal,
    intervalo_reexibicao_dias: c.intervalo_reexibicao_dias != null ? String(c.intervalo_reexibicao_dias) : '',
    politica_reexibicao: c.politica_reexibicao,
    reexibir_apos_dias: c.reexibir_apos_dias != null ? String(c.reexibir_apos_dias) : '',
    encerrar_apos_evento: c.encerrar_apos_evento,
    evento_conclusao: c.evento_conclusao ?? '',
    // texto_botao/url_botao só existem juntos (ver montarPayloadCampanha) —
    // a presença de qualquer um dos dois já indica CTA habilitado.
    cta_habilitado: Boolean(c.texto_botao || c.url_botao),
    segmentar_cliente_ids: c.segmentar_cliente_ids,
    segmentar_unidade_ids: c.segmentar_unidade_ids,
    segmentar_perfis: c.segmentar_perfis,
    segmentar_usuario_tipos: c.segmentar_usuario_tipos,
    segmentar_estados: c.segmentar_estados,
    segmentar_dominios: c.segmentar_dominios,
    // destaques[] tem prioridade; sem nenhum item (campanha antiga que ainda
    // não passou pelo backfill, ou resposta de um endpoint que não inclui a
    // relação), cai pro fallback legado: 1 pseudo-item a partir dos campos
    // únicos — mesma lógica de destaqueElementoResolverItens em widget.js.
    destaques: c.destaques && c.destaques.length > 0
      ? c.destaques.map(item => ({
          id: item.id,
          data_cy: item.data_cy,
          texto_badge: item.texto_badge ?? '',
          titulo: item.titulo,
          descricao: item.descricao,
          cta_habilitado: Boolean(item.texto_botao || item.url_botao),
          texto_botao: item.texto_botao ?? '',
          url_botao: item.url_botao ?? '',
        }))
      : c.modo_exibicao === FORMATO_DESTAQUE_ELEMENTO && c.data_cy
        ? [{
            data_cy: c.data_cy,
            texto_badge: c.subtitulo ?? '',
            titulo: c.titulo,
            descricao: c.descricao,
            cta_habilitado: Boolean(c.texto_botao || c.url_botao),
            texto_botao: c.texto_botao ?? '',
            url_botao: c.url_botao ?? '',
          }]
        : [],
    // Etapa 7 — mesmo raciocínio de fallback de `destaques` acima
    // (conteudoResolverItens em widget.js): conteudos[] tem prioridade;
    // sem nenhum item (campanha antiga que nunca teve `conteudos`, ou
    // resposta de um endpoint que não inclui a relação), inicializa o editor
    // com 1 pseudo-item a partir dos campos legados — nunca apaga/altera
    // esses campos, só espelha pra dar um ponto de partida editável.
    modo_navegacao: c.modo_navegacao === 'SLIDES' ? 'SLIDES' : 'SCROLL',
    conteudos: c.conteudos && c.conteudos.length > 0
      ? c.conteudos.map(item => ({
          id: item.id,
          titulo: item.titulo,
          descricao: item.descricao,
          descricao_rich: item.descricao_rich ?? null,
          imagem_url: item.imagem_url ?? '',
          video_url: item.video_url ?? '',
          cta_habilitado: Boolean(item.texto_botao || item.url_botao),
          texto_botao: item.texto_botao ?? '',
          url_botao: item.url_botao ?? '',
        }))
      : [{
          titulo: c.titulo,
          descricao: c.descricao,
          descricao_rich: c.descricao_rich ?? null,
          imagem_url: c.imagem_url ?? '',
          video_url: c.video_url ?? '',
          cta_habilitado: Boolean(c.texto_botao || c.url_botao),
          texto_botao: c.texto_botao ?? '',
          url_botao: c.url_botao ?? '',
        }],
    // Regras ADICIONAIS = todas menos a `ordem: 0` (a base, que já hidrata
    // modo_identificacao/tela/data_cy/url_contem acima). Campanha antiga /
    // resposta sem a relação `regras` => lista vazia.
    regras_extra: (c.regras ?? [])
      .slice()
      .sort((a, b) => a.ordem - b.ordem)
      .filter(r => r.ordem !== 0)
      .map(r => ({
        modo_identificacao: (r.modo_identificacao === 'data_cy' || r.modo_identificacao === 'url_contem' ? r.modo_identificacao : 'sistema_tela') as ModoRegraExtra,
        tela: r.tela ?? '',
        url_contem: r.url_contem ?? '',
        data_cy: r.data_cy ?? '',
      })),
  }
}

// FormState -> array `regras_exibicao` do payload: a regra base (campos
// principais) seguida das extras. Descarta extra sem o campo do seu modo
// preenchido (linha em branco que o usuário adicionou e não preencheu). O
// backend revalida/normaliza tudo (normalizarRegrasExibicao).
export function montarRegrasExibicaoPayload(form: FormState): Array<{ modo_identificacao: string; tela: string | null; url_contem: string | null; data_cy: string | null }> {
  const base = {
    modo_identificacao: form.modo_identificacao || 'sistema_tela',
    tela: form.modo_identificacao === 'sistema_tela' ? (form.tela.trim() || TELA_PADRAO) : null,
    url_contem: form.modo_identificacao === 'url_contem' ? (form.url_contem.trim() || null) : null,
    data_cy: form.modo_identificacao === 'data_cy' ? (form.data_cy.trim() || null) : null,
  }
  const extras = form.regras_extra
    .map(r => ({
      modo_identificacao: r.modo_identificacao,
      tela: r.modo_identificacao === 'sistema_tela' ? (r.tela.trim() || null) : null,
      url_contem: r.modo_identificacao === 'url_contem' ? (r.url_contem.trim() || null) : null,
      data_cy: r.modo_identificacao === 'data_cy' ? (r.data_cy.trim() || null) : null,
    }))
    .filter(r =>
      (r.modo_identificacao === 'sistema_tela' && r.tela) ||
      (r.modo_identificacao === 'url_contem' && r.url_contem) ||
      (r.modo_identificacao === 'data_cy' && r.data_cy)
    )
  return [base, ...extras]
}

// O formulário canônico é o fluxo mantido pra edição — hidratarFormState/
// montarPayloadCampanha acima cobrem com segurança todos os formatos que o
// Form.tsx legado suportava (comunicado/modal, NPS, gatilho por tela/evento,
// destino por data-cy/URL, feedback, segmentação, reexibição, vigência, CTA,
// múltiplos destaques), então toda campanha edita por lá agora. Form.tsx já
// foi removido do repositório; App.tsx usa CampanhaFormIndex na rota
// canônica. Vive neste módulo (e não em utils/campanha.ts, que
// reexporta) porque utils/campanha.ts lê `import.meta.env`/`window` no
// top-level e não pode ser importado fora do Vite — este arquivo precisa
// continuar puro pra ser testável com node:test.
export function rotaEditarCampanha(c: Pick<Campanha, 'id'>): string {
  return `/campanhas/${c.id}/editar`
}

// ─── Vigência na edição ────────────────────────────────────────────────────

type VigenciaForm = Pick<FormState,
  'modo_inicio' | 'modo_fim' | 'data_inicio_data' | 'data_inicio_hora' | 'data_fim_data' | 'data_fim_hora'>

function vigenciaPayload(form: VigenciaForm): { data_inicio: string | null; data_fim: string | null } {
  return {
    data_inicio: form.modo_inicio === 'agendado'
      ? (combinarDataHoraISO(form.data_inicio_data, form.data_inicio_hora) || null)
      : null,
    data_fim: form.modo_fim === 'em_data'
      ? (combinarDataHoraISO(form.data_fim_data, form.data_fim_hora) || null)
      : null,
  }
}

// Compara modo e, só no modo com data, os campos digitados (inputs ocultos não contam). Comparar o
// payload não serve: um lado incompleto viraria `null`, igual a "sem data".
export function vigenciaAlterada(form: VigenciaForm, base: VigenciaForm): { inicio: boolean; fim: boolean } {
  const inicio = (f: VigenciaForm) => (f.modo_inicio === 'agendado' ? `${f.data_inicio_data.trim()}T${f.data_inicio_hora.trim()}` : '')
  const fim = (f: VigenciaForm) => (f.modo_fim === 'em_data' ? `${f.data_fim_data.trim()}T${f.data_fim_hora.trim()}` : '')
  return { inicio: inicio(form) !== inicio(base), fim: fim(form) !== fim(base) }
}

// Sem base (criação) valida os dois lados. Na edição, só o que mudou; a ordem usa o valor persistido,
// com segundos, do lado intocado (o mesmo par que o backend valida com o PUT parcial).
export function validarVigenciaForm(
  form: VigenciaForm,
  base: (VigenciaForm & Pick<FormState, 'data_inicio' | 'data_fim'>) | null = null,
): string | null {
  const alterada = base ? vigenciaAlterada(form, base) : { inicio: true, fim: true }
  if (!alterada.inicio && !alterada.fim) return null
  if (alterada.inicio && form.modo_inicio === 'agendado') {
    if (!form.data_inicio_data.trim()) return 'Escolha a data de início da campanha ou selecione "Ao publicar".'
    if (!form.data_inicio_hora.trim()) return 'Informe a hora de início da campanha.'
  }
  if (alterada.fim && form.modo_fim === 'em_data') {
    if (!form.data_fim_data.trim()) return 'Escolha a data de término da campanha ou selecione "Sem data final".'
    if (!form.data_fim_hora.trim()) return 'Informe a hora de término da campanha.'
  }
  const digitada = vigenciaPayload(form)
  const inicio = base && !alterada.inicio ? base.data_inicio : digitada.data_inicio
  const fim = base && !alterada.fim ? base.data_fim : digitada.data_fim
  if (inicio && fim && new Date(inicio).getTime() >= new Date(fim).getTime()) {
    return 'A data de início deve ser anterior à data de término.'
  }
  return null
}

// PUT de edição: cada data só vai se mudou. O campo ausente mantém o valor salvo no backend,
// com os segundos que os inputs (minuto) descartam. A criação usa montarPayloadCampanha inteiro.
export function montarPayloadEdicao(form: FormState, base: FormState): Record<string, unknown> {
  const payload = montarPayloadCampanha(form)
  const alterada = vigenciaAlterada(form, base)
  if (!alterada.inicio) delete payload.data_inicio
  if (!alterada.fim) delete payload.data_fim
  return payload
}

// Término gravado pelo backend (ex.: Encerrar) aplicado ao form/base, sem tocar nos demais campos.
export function aplicarFimPersistido(form: FormState, dataFim: string | null | undefined): FormState {
  const { data, hora } = separarDataHora(dataFim)
  return { ...form, data_fim: dataFim ?? '', modo_fim: resolverModoFim(dataFim), data_fim_data: data, data_fim_hora: hora }
}

// Datas que mudaram no servidor: a base recebe sempre; o form, só no lado sem edição pendente.
export function reconciliarVigencia(
  form: FormState,
  base: FormState,
  mudou: { data_inicio?: string | null; data_fim?: string | null },
): { form: FormState; base: FormState } {
  const editado = vigenciaAlterada(form, base)
  let novo = { form, base }
  if (mudou.data_inicio !== undefined) {
    const { data, hora } = separarDataHora(mudou.data_inicio)
    const inicio = {
      data_inicio: mudou.data_inicio ?? '', modo_inicio: resolverModoInicio(mudou.data_inicio),
      data_inicio_data: data, data_inicio_hora: hora,
    }
    novo = { form: editado.inicio ? novo.form : { ...novo.form, ...inicio }, base: { ...novo.base, ...inicio } }
  }
  if (mudou.data_fim !== undefined) {
    novo = {
      form: editado.fim ? novo.form : aplicarFimPersistido(novo.form, mudou.data_fim),
      base: aplicarFimPersistido(novo.base, mudou.data_fim),
    }
  }
  return novo
}

// ─── Status de exibição (Fase 2 dos 3 status) ──────────────────────────────
// `status` persistido é sempre a fonte de verdade: RASCUNHO e INATIVA nunca
// viram "Agendada"/"Encerrada" — essas duas são só uma leitura de período
// (data_inicio/data_fim) que só faz sentido pra uma campanha já ATIVA. Vive
// aqui (não em utils/campanha.ts, que só reexporta) pelo mesmo motivo de
// rotaEditarCampanha acima: utils/campanha.ts lê import.meta.env/window no
// top-level e não pode ser importado fora do Vite.
export function getStatus(c: Pick<Campanha, 'status' | 'data_inicio' | 'data_fim'>): StatusCampanha {
  if (c.status === 'RASCUNHO') return 'rascunho'
  if (c.status === 'INATIVA') return 'inativa'
  const now = new Date()
  if (c.data_inicio && new Date(c.data_inicio) > now) return 'agendada'
  if (c.data_fim && new Date(c.data_fim) < now) return 'encerrada'
  return 'ativa'
}

// "Até responder/confirmar" exige uma ação final: feedback e confirmação preservam a frequência escolhida;
// só "Apenas visualizar" (sem ação) volta para "uma vez". Demais políticas nunca são alteradas aqui.
export function ajusteFrequenciaPorAcaoFinal(
  acao: 'feedback' | 'confirmacao' | 'visualizacao',
  politica: string,
): Partial<Pick<FormState, 'mostrar_uma_vez' | 'politica_reexibicao' | 'reexibir_apos_dias'>> {
  if (acao !== 'visualizacao' || politica !== 'ate_responder_ou_confirmar') return {}
  return { mostrar_uma_vez: true, politica_reexibicao: 'uma_vez_apos_visualizacao', reexibir_apos_dias: '' }
}

// ─── Payload: FormState -> POST/PUT ────────────────────────────────────────
// Espalha `form` inteiro primeiro (round-trip seguro por padrão: qualquer
// campo sem override abaixo volta exatamente como foi carregado) e só
// sobrescreve o que precisa de normalização/derivação.
//
// Bug corrigido nesta rodada: antes, `feedback_habilitado` e
// `observacao_obrigatoria` eram forçados a `false` sempre que
// `exige_confirmacao_leitura` fosse `true` — mas o backend permite os dois
// juntos (validarFechamentoObrigatorio só exige que PELO MENOS um esteja
// ativo, nunca que sejam mutuamente exclusivos), e o Form.tsx legado nunca
// impediu essa combinação. Uma campanha antiga com feedback_habilitado=true
// E exige_confirmacao_leitura=true tinha o feedback zerado silenciosamente
// ao salvar sem tocar em nada — mesmo sem o usuário mexer na aba Feedback.
export function montarPayloadCampanha(form: FormState): Record<string, unknown> {
  const exigeConfirmacao = Boolean(form.exige_confirmacao_leitura)
  const { destaques, conteudos, regras_extra: _regrasExtra, observacao_por_categoria: _obsPorCat, observacao_categorias: _obsCats, ...camposComuns } = form
  // Continua garantindo que a campanha sempre tenha alguma saída (fechar,
  // feedback ou confirmação) — mas agora só reage ao estado REAL de
  // feedback_habilitado, nunca a uma versão artificialmente zerada dele, o
  // que também elimina qualquer risco de cascata do bug acima.
  const exigeSaidaObrigatoria = !form.permitir_fechar_modal && !exigeConfirmacao && !form.feedback_habilitado
  // SEC-CTA-01 — url_botao/video_url do topo são o espelho legado, sem campo na tela. Se o salvo for
  // inválido, segue o primeiro conteúdo (já validado); no destaque o vídeo não é enviado (fica como está)
  // e o link é recalculado pelo servidor a partir do primeiro destaque.
  const destaque = form.modo_exibicao === FORMATO_DESTAQUE_ELEMENTO
  const videoLegadoInvalido = urlCampanhaInvalida(form.video_url, 'video')
  const linkLegado = urlCampanhaInvalida(form.url_botao, 'cta')
    ? (destaque || !conteudos[0]?.cta_habilitado ? '' : conteudos[0].url_botao)
    : form.url_botao
  const embedUrl = converterVideoEmbed(videoLegadoInvalido ? (conteudos[0]?.video_url ?? '') : form.video_url)

  const payload: Record<string, unknown> = {
    ...camposComuns,
    nome_interno: (form.nome_interno ?? '').trim(),
    permitir_fechar_modal: exigeSaidaObrigatoria ? true : form.permitir_fechar_modal,
    feedback_habilitado: form.feedback_habilitado,
    observacao_obrigatoria: form.observacao_obrigatoria,
    // NPS por categoria: só vira objeto quando o toggle está ligado; caso
    // contrário null => backend/widget usam o comportamento legado.
    observacao_categorias: form.observacao_por_categoria
      ? {
          promotor: { ...form.observacao_categorias.promotor, mensagem: form.observacao_categorias.promotor.mensagem.trim() },
          neutro: { ...form.observacao_categorias.neutro, mensagem: form.observacao_categorias.neutro.mensagem.trim() },
          detrator: { ...form.observacao_categorias.detrator, mensagem: form.observacao_categorias.detrator.mensagem.trim() },
        }
      : null,
    // Destaque em elemento reaproveita subtitulo como texto do badge —
    // "Novo" é o default explícito quando o campo fica em branco (ver
    // CampoDock "Texto do badge" no dock lateral).
    subtitulo: form.modo_exibicao === FORMATO_DESTAQUE_ELEMENTO
      ? (form.subtitulo.trim() || 'Novo')
      : (form.subtitulo || null),
    imagem_url: normalizarImagemUrl(form.imagem_url) || null,
    icone_url: normalizarImagemUrl(form.icone_url) || null,
    video_url: embedUrl || null,
    texto_botao: form.cta_habilitado ? (form.texto_botao.trim() || null) : null,
    url_botao: form.cta_habilitado ? (normalizarUrl(linkLegado) || null) : null,
    evento: form.evento || null,
    tela: form.modo_identificacao === 'sistema_tela' ? (form.tela || TELA_PADRAO) : '',
    data_cy: form.data_cy || null,
    url_contem: normalizarUrlContem(form.url_contem) || null,
    // Múltiplas telas/URLs: regra base (campos principais) + extras. O backend
    // (normalizarRegrasExibicao) revalida, deduplica e re-espelha a regra 0
    // nas colunas legadas acima.
    regras_exibicao: montarRegrasExibicaoPayload(form),
    atraso_ms: Number(form.atraso_ms || 800),
    prioridade: Number(form.prioridade || 0),
    ordem: Number(form.ordem || 1),
    // Etapa 2 — vigência: 'imediato'/'sem_data' => null; senão combina o par
    // (data, hora) num ISO com offset -03:00 (America/Sao_Paulo). Par sem
    // data preenchida também vira null (a UI da Etapa 3 impede submeter
    // "agendado" sem data; aqui só não quebra). Opcionais e independentes —
    // qualquer combinação é aceita; o backend valida início < fim quando
    // ambos existirem.
    ...vigenciaPayload(form),
    pergunta_feedback: form.pergunta_feedback || null,
    intervalo_reexibicao_dias: form.intervalo_reexibicao_dias !== '' ? Number(form.intervalo_reexibicao_dias) : null,
    reexibir_apos_dias: form.reexibir_apos_dias !== '' ? Number(form.reexibir_apos_dias) : null,
    evento_conclusao: form.evento_conclusao.trim() || null,
    // Fonte de verdade pra destaque_elemento (Fase 2) — os campos únicos
    // acima (subtitulo/titulo/descricao/texto_botao/url_botao/data_cy) são
    // ignorados pelo backend nesse formato; ele os recalcula a partir do
    // primeiro item (ver server/src/controllers/campanhas.ts).
    ...(form.modo_exibicao === FORMATO_DESTAQUE_ELEMENTO && {
      destaques: destaques.map(item => ({
        // Preserva o id de itens já existentes -> backend faz UPDATE
        // (mantém o id estável); item novo (sem id) -> CREATE. Omitir a
        // chave (em vez de mandar `id: undefined`) evita ambiguidade no
        // JSON.stringify do fetch — undefined nunca vira `"id":null`.
        ...(item.id && { id: item.id }),
        data_cy: item.data_cy.trim(),
        texto_badge: item.texto_badge.trim() || 'Novo',
        titulo: item.titulo.trim(),
        descricao: item.descricao.trim(),
        texto_botao: item.cta_habilitado ? (item.texto_botao.trim() || null) : null,
        url_botao: item.cta_habilitado ? (normalizarUrl(item.url_botao) || null) : null,
      })),
    }),
    // Etapa 7 — múltiplos conteúdos (independente do bloco de destaques
    // acima). Fora de FORMATO_DESTAQUE_ELEMENTO só: destaque_elemento já tem
    // seu próprio mecanismo de N itens (destaques) e nunca renderiza
    // conteudos[] no widget — mandar aqui só criaria linhas órfãs no banco.
    ...(form.modo_exibicao !== FORMATO_DESTAQUE_ELEMENTO && {
      modo_navegacao: form.modo_navegacao,
      conteudos: conteudos.map(item => ({
        // Mesmo raciocínio de destaques acima: preserva o id de itens já
        // existentes -> UPDATE; item novo (sem id) -> CREATE.
        ...(item.id && { id: item.id }),
        titulo: item.titulo.trim(),
        descricao: item.descricao.trim(),
        descricao_rich: item.descricao_rich,
        imagem_url: normalizarImagemUrl(item.imagem_url) || null,
        video_url: converterVideoEmbed(item.video_url) || null,
        texto_botao: item.cta_habilitado ? (item.texto_botao.trim() || null) : null,
        url_botao: item.cta_habilitado ? (normalizarUrl(item.url_botao) || null) : null,
      })),
    }),
  }
  if (destaque && videoLegadoInvalido) delete payload.video_url
  return payload
}

// ─── Etapa 8 — resolução de conteúdos pros previews (React) ────────────────
// Helper único e pequeno, reaproveitado pelos dois previews da campanha
// (PreviewCampanhaModal em CampanhaForm.tsx, que trabalha com FormState
// ainda não salvo; CampanhaPreview em Preview.tsx, que trabalha com a
// Campanha já persistida) — mesma regra de fallback já usada no backend
// (conteudoResolverItens em server/src/controllers/campanhas.ts, embora lá
// a decisão seja "tem linha na relação?") e no widget (conteudoResolverItens
// em web/public/widget.js): `conteudos` tem prioridade; vazio cai pro
// pseudo-item legado. Cada preview normaliza sua própria fonte (FormState ou
// Campanha) pra este formato antes de chamar — o helper em si não conhece
// nenhum dos dois tipos, só decide qual lista usar.
export interface ConteudoPreviewItem {
  id?: string
  titulo: string
  descricao: string
  descricao_rich: RichTextDocument | null
  imagem_url: string
  video_url: string
  texto_botao: string
  url_botao: string
}

export function resolverConteudosPreview(conteudos: ConteudoPreviewItem[], legado: ConteudoPreviewItem): ConteudoPreviewItem[] {
  return conteudos.length > 0 ? conteudos : [legado]
}

// ─── Cor principal do sistema (aparência do widget) ───────────────────────
// Fonte única da cor de ação usada por TODOS os previews de campanha do
// admin (PreviewCampanhaModal e o card de destaque em CampanhaForm.tsx,
// CampanhaPreview em Preview.tsx). O valor vem de
// GET /aparencia-widget/:sistema (com fallback pra /aparencia-widget/default),
// os mesmos registros AparenciaWidget que o widget real resolve em
// server/src/controllers/widget.ts (buscarAparencia). HEX de 6 dígitos com #
// obrigatório; qualquer outra coisa (null, vazio, formato inválido) cai no
// fallback — o widget real, sem cor_principal, também cai no fallback do CSS
// (var(--up-primary, #0058be) em web/public/widget.js); aqui o tom histórico
// da simulação é #0064e0, preservado pra não mudar o visual de quem nunca
// configurou aparência.
export function corSistemaValida(valor: string | null | undefined): string {
  const cor = valor?.trim()
  return cor && /^#[0-9a-fA-F]{6}$/.test(cor) ? cor : '#0064e0'
}

// Versão translúcida da cor principal, espelhando a custom property
// --up-primary-soft que o widget real deriva com corRgbaTour(hex, alpha)
// (web/public/widget.js) — usada nos fundos/realços suaves do mesmo tom
// (ex.: o círculo do ícone no cabeçalho da modal simulada).
export function corSistemaTranslucida(hex: string, alpha: number): string {
  const limpo = hex.replace('#', '')
  const cheio = limpo.length === 3 ? limpo.split('').map(c => c + c).join('') : limpo
  const num = Number.parseInt(cheio, 16)
  if (Number.isNaN(num)) return hex
  const r = (num >> 16) & 255
  const g = (num >> 8) & 255
  const b = num & 255
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}


// Segmentação por lista (perfis, tipos, estados, IDs) — "A, B,C" -> ['A','B','C'].
// Remove vazios e duplicados (comparação exata, preserva a grafia digitada).
// Espelha parseArray de server/src/controllers/campanhas.ts.
export function parseListaSegmentacao(texto: string): string[] {
  const vistos = new Set<string>()
  const itens: string[] = []
  for (const bruto of texto.split(',')) {
    const item = bruto.trim()
    if (!item || vistos.has(item)) continue
    vistos.add(item)
    itens.push(item)
  }
  return itens
}

// Texto exibido a partir da lista salva (inverso de parseListaSegmentacao).
export function formatarListaSegmentacao(lista: string[]): string {
  return lista.join(', ')
}
