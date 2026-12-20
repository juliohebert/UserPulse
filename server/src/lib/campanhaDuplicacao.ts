import { Prisma } from '@prisma/client'
import prisma from './prisma'
import { checarLimiteCampanhasAtivas, deveChecarLimiteCadastro, planoEfetivoParaLimite, TenantComPlano } from './tenantGuards'
import { normalizarRegrasExibicao } from './regrasExibicao'
import { STATUS_INICIAL_CAMPANHA, sincronizarAtivoComStatus } from './campanhaStatus'
import { vigenciaCopiaCampanha } from './campanhaVigencia'
import { gerarSlugBase, slugUnico } from './campanhaSlug'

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
  | { resultado: 'duplicada'; copia: unknown }

// BUG-001 — duplicações simultâneas escolhiam o mesmo slug (leitura e insert separados) e a segunda caía na
// restrição única (tenant_id, slug) como 500; o limite do trial também era conferido sem exclusão mútua. Agora
// limite, slug e create rodam numa transação que primeiro toma um advisory lock POR TENANT
// (pg_advisory_xact_lock): duplicações do mesmo tenant ficam em fila, outros tenants não são tocados, e o lock
// cai no commit/rollback. A única fonte de colisão que sobra é uma criação/edição de campanha fora da duplicação
// (não travada) pegando o mesmo slug entre a escolha e o insert: nesse caso, e só nele, há UMA nova tentativa.
// maxWait/timeout cobrem a fila do tenant (padrões do Prisma, 2s/5s, são curtos para isso); estourou: 500, sem retry.
const OPCOES_TRANSACAO = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  maxWait: 10_000,
  timeout: 15_000,
}
const TENTATIVAS_SLUG = 2

function conflitoDeSlug(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') return false
  const alvo = (err.meta as { target?: unknown } | undefined)?.target
  return Array.isArray(alvo) ? alvo.includes('slug') : typeof alvo === 'string' && alvo.includes('slug')
}

export async function duplicarCampanha(id: string, tenantId: string, tenant: TenantComPlano): Promise<ResultadoDuplicacao> {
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

  for (let tentativa = 1; ; tentativa++) {
    try {
      return await prisma.$transaction(async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'campanha_duplicar:' + tenantId}, 0))`

        // Fase 6D — a cópia nasce sempre em RASCUNHO (ver `status`/`ativo` em montarDadosCopia),
        // mas em trial o limite conta TOTAL cadastrado: sem esta checagem,
        // duplicar seria um jeito de contornar o limite (nunca dispara o bloqueio
        // de "ativação", já que a cópia nunca nasce ATIVA). Planos pagos
        // continuam podendo duplicar livremente (deveChecarLimiteCadastro(false, plano)).
        // Dentro do lock: a contagem enxerga tudo o que as duplicações anteriores do tenant confirmaram. Conta pela
        // própria transação (tx): pedir outra conexão ao pool enquanto os que esperam o lock seguram as suas
        // poderia travar o pool inteiro.
        if (deveChecarLimiteCadastro(false, tenant.plano)) {
          const limite = await checarLimiteCampanhasAtivas(tenantId, planoEfetivoParaLimite(tenant), undefined, tx)
          if (limite) return { resultado: 'limite_atingido', motivo: limite } as const
        }

        const nomeInternoCopia = `Cópia de ${original.nome_interno}`
        const slug = await slugUnico(tenantId, gerarSlugBase(nomeInternoCopia), undefined, tx)

        // A cópia nasce em RASCUNHO para não publicar automaticamente e não herda
        // feedbacks, eventos, confirmações nem etapas de jornada da campanha original.
        const copia = await tx.campanha.create({
          data: montarDadosCopia(original, tenantId, nomeInternoCopia, slug),
          include: {
            _count: { select: { feedbacks: true } },
            destaques: { orderBy: { ordem: 'asc' } },
            conteudos: { orderBy: { ordem: 'asc' } },
            regras: { orderBy: { ordem: 'asc' } },
          },
        })
        return { resultado: 'duplicada', copia } as const
      }, OPCOES_TRANSACAO)
    } catch (err) {
      if (tentativa < TENTATIVAS_SLUG && conflitoDeSlug(err)) continue
      throw err
    }
  }
}
