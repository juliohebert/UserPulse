import { Prisma } from '@prisma/client'
import prisma from './prisma'
import type { TenantComPlano } from './tenantGuards'
import { normalizarRegrasExibicao } from './regrasExibicao'
import { STATUS_INICIAL_CAMPANHA, sincronizarAtivoComStatus } from './campanhaStatus'
import { vigenciaCopiaCampanha } from './campanhaVigencia'
import { cadastrarCampanhaNoLimite } from './campanhaCadastro'
import { erroUrlCampanha } from './validacao'
import type { ChaveCriacao } from './campanhaChaveCriacao'

// Duplicação de campanha (REF-010, ARQ-002/M7). HTTP, autorização e o bloqueio de escrita do tenant ficam
// no controller. Aqui: busca no tenant, limite de cadastro, slug e um único create aninhado (que o Prisma
// executa numa transação: ou a cópia inteira é gravada, ou nada). Erros do banco sobem para o chamador.

type CampanhaComItens = Prisma.CampanhaGetPayload<{ include: { destaques: true; conteudos: true; regras: true } }>

// Mapeamento puro: o que é copiado e o que é reiniciado. `categoria` e `tipo_avaliacao_feedback` não são
// copiados (comportamento anterior; nenhuma tela grava esses campos).
function montarDadosCopia(original: CampanhaComItens, tenantId: string, nomeInternoCopia: string, slug: string): Prisma.CampanhaUncheckedCreateInput {
  return {
    tenant_id: tenantId,
    slug,
    nome_interno: nomeInternoCopia,
    titulo: original.titulo,
    subtitulo: original.subtitulo,
    descricao: original.descricao,
    descricao_rich: original.descricao_rich === null ? Prisma.DbNull : original.descricao_rich,
    tipo: original.tipo,
    sistema: original.sistema,
    tela: original.tela,
    imagem_url: original.imagem_url,
    icone_url: original.icone_url,
    video_url: original.video_url,
    texto_botao: original.texto_botao,
    url_botao: original.url_botao,
    feedback_habilitado: original.feedback_habilitado,
    modo_exibicao: original.modo_exibicao,
    gatilho: original.gatilho,
    evento: original.evento,
    modo_identificacao: original.modo_identificacao,
    data_cy: original.data_cy,
    url_contem: original.url_contem,
    atraso_ms: original.atraso_ms,
    mostrar_uma_vez: original.mostrar_uma_vez,
    prioridade: original.prioridade,
    ordem: original.ordem,
    status: STATUS_INICIAL_CAMPANHA,
    ativo: sincronizarAtivoComStatus(STATUS_INICIAL_CAMPANHA),
    // Vigência (Etapa 4) — NUNCA herda data_inicio/data_fim: o período é
    // específico da publicação da campanha original. A cópia nasce
    // RASCUNHO sem agendamento nem término (ver vigenciaCopiaCampanha).
    ...vigenciaCopiaCampanha(original.data_inicio, original.data_fim),
    pergunta_feedback: original.pergunta_feedback,
    observacao_obrigatoria: original.observacao_obrigatoria,
    observacao_categorias: original.observacao_categorias === null
      ? Prisma.DbNull
      : original.observacao_categorias as Prisma.InputJsonValue,
    exige_confirmacao_leitura: original.exige_confirmacao_leitura,
    permitir_fechar_modal: original.permitir_fechar_modal,
    intervalo_reexibicao_dias: original.intervalo_reexibicao_dias,
    politica_reexibicao: original.politica_reexibicao,
    reexibir_apos_dias: original.reexibir_apos_dias,
    encerrar_apos_evento: original.encerrar_apos_evento,
    evento_conclusao: original.evento_conclusao,
    segmentar_cliente_ids: original.segmentar_cliente_ids,
    segmentar_unidade_ids: original.segmentar_unidade_ids,
    segmentar_perfis: original.segmentar_perfis,
    segmentar_usuario_tipos: original.segmentar_usuario_tipos,
    segmentar_estados: original.segmentar_estados,
    segmentar_dominios: original.segmentar_dominios,
    modo_navegacao: original.modo_navegacao,
    ...(original.destaques.length > 0 && {
      destaques: {
        create: original.destaques.map(d => ({
          tenant_id: tenantId,
          ordem: d.ordem,
          data_cy: d.data_cy,
          texto_badge: d.texto_badge,
          titulo: d.titulo,
          descricao: d.descricao,
          texto_botao: d.texto_botao,
          url_botao: d.url_botao,
          ativo: d.ativo,
        })),
      },
    }),
    ...(original.conteudos.length > 0 && {
      conteudos: {
        create: original.conteudos.map(c => ({
          tenant_id: tenantId,
          ordem: c.ordem,
          titulo: c.titulo,
          descricao: c.descricao,
          descricao_rich: c.descricao_rich === null ? Prisma.DbNull : c.descricao_rich,
          imagem_url: c.imagem_url,
          video_url: c.video_url,
          texto_botao: c.texto_botao,
          url_botao: c.url_botao,
        })),
      },
    }),
    // Copia TODAS as regras de exibição (múltiplas telas/URLs). Backfill
    // garante >= 1; se por algum motivo não houver, cai na regra base
    // sintetizada das colunas legadas da original.
    regras: {
      create: normalizarRegrasExibicao(
        original.regras.map(r => ({ modo_identificacao: r.modo_identificacao, tela: r.tela, url_contem: r.url_contem, data_cy: r.data_cy })),
        { modo_identificacao: original.modo_identificacao, tela: original.tela, url_contem: original.url_contem, data_cy: original.data_cy },
      ).map(r => ({
        modo_identificacao: r.modo_identificacao,
        tela: r.tela,
        url_contem: r.url_contem,
        data_cy: r.data_cy,
        ordem: r.ordem,
      })),
    },
  }
}

export type ResultadoDuplicacao =
  | { resultado: 'nao_encontrada' }
  | { resultado: 'limite_atingido'; motivo: string }
  | { resultado: 'chave_em_conflito' }
  | { resultado: 'url_invalida' }
  | { resultado: 'duplicada'; copia: unknown }

// Formato da resposta, igual na cópia nova e na repetição com a mesma chave.
const INCLUDE_COPIA = {
  _count: { select: { feedbacks: true } },
  destaques: { orderBy: { ordem: 'asc' } },
  conteudos: { orderBy: { ordem: 'asc' } },
  regras: { orderBy: { ordem: 'asc' } },
} satisfies Prisma.CampanhaInclude

class ErroUrlInvalidaNaOrigem extends Error {}

// SEC-CTA-01 — nunca grava um registro novo com URL inválida herdada (checa só o que seria copiado).
function exigirUrlsValidas(original: CampanhaComItens): void {
  const copiados: Array<{ url_botao?: string | null; video_url?: string | null }> = [original, ...original.destaques, ...original.conteudos]
  if (copiados.some(c => erroUrlCampanha(c.url_botao, 'cta') || erroUrlCampanha(c.video_url, 'video'))) {
    throw new ErroUrlInvalidaNaOrigem()
  }
}

// BUG-001/BUG-002 — limite, slug e insert rodam em cadastrarCampanhaNoLimite (lock por tenant compartilhado com criar).
export async function duplicarCampanha(id: string, tenantId: string, tenant: TenantComPlano, pedido?: ChaveCriacao): Promise<ResultadoDuplicacao> {
  // Só os destaques ATIVOS — a cópia reflete o que está configurado hoje,
  // nunca itens já removidos (ativo:false) que só existem pra preservar
  // histórico de eventos da campanha original.
  const original = await prisma.campanha.findFirst({
    where: { id, tenant_id: tenantId },
    include: {
      destaques: { where: { ativo: true }, orderBy: { ordem: 'asc' } },
      conteudos: { orderBy: { ordem: 'asc' } },
      regras: { orderBy: { ordem: 'asc' } },
    },
  })
  if (!original) return { resultado: 'nao_encontrada' }

  const nomeInternoCopia = `Cópia de ${original.nome_interno}`
  // A cópia nasce em RASCUNHO para não publicar automaticamente e não herda
  // feedbacks, eventos, confirmações nem etapas de jornada da campanha original.
  try {
    const r = await cadastrarCampanhaNoLimite(tenantId, tenant, nomeInternoCopia, (tx, slug) => {
      // Só no insert: replay, conflito de chave e limite são resolvidos antes, mesmo se a origem ficou inválida.
      exigirUrlsValidas(original)
      return tx.campanha.create({
        data: montarDadosCopia(original, tenantId, nomeInternoCopia, slug),
        include: INCLUDE_COPIA,
      })
    }, pedido && {
      ...pedido,
      buscar: (tx, campanhaId) => tx.campanha.findFirst({ where: { id: campanhaId, tenant_id: tenantId }, include: INCLUDE_COPIA }),
    })
    if (r.resultado !== 'cadastrada') return r
    return { resultado: 'duplicada', copia: r.campanha }
  } catch (err) {
    if (err instanceof ErroUrlInvalidaNaOrigem) return { resultado: 'url_invalida' }
    throw err
  }
}
