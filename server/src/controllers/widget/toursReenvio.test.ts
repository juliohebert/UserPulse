import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'
import prisma from '../../lib/prisma'
import { registrarEventoTour } from './tours'

// Reenvio de conclusão em Jornada (a resposta da primeira se perdeu): o servidor deduplica o evento do Tour e ainda
// confirma a etapa. Sem banco: os métodos do Prisma usados são substituídos e restaurados ao final.

const corpo = {
  public_key: 'pk', tour_id: 't1', tipo_evento: 'concluido', passo_ordem: 0, usuario_id: 'u1', execucao_id: 'x1',
  origem: 'jornada', gatilho: 'etapa_jornada', jornada_id: 'j1', bloco_id: 'b1', etapa_id: 'e1', execucao_jornada_id: 'xj1',
}
const etapaGravada = {
  jornada_id: 'j1', bloco_id: 'b1', etapa_id: 'e1', tipo_evento: 'etapa_concluida', usuario_id: 'u1', execucao_jornada_id: 'xj1',
}

async function reenviar(etapa: typeof etapaGravada | null) {
  const db = prisma as any
  const originais = [db.tenant.findUnique, db.tourGuiado.findUnique, db.etapaJornada.findFirst, db.eventoTour.findUnique, db.$transaction]
  let transacoes = 0
  const upserts: string[] = []
  db.tenant.findUnique = async () => ({ id: 'ten', status: 'ACTIVE', onboarding_interno: false })
  db.tourGuiado.findUnique = async () => ({ id: 't1', tenant_id: 'ten', ativo: true, permite_jornada: true, gatilhos: [], sistema: null })
  db.etapaJornada.findFirst = async () => ({ tour_id: 't1' })
  db.eventoTour.findUnique = async () => ({ ...corpo })
  db.$transaction = async (fn: (tx: unknown) => unknown) => {
    if (++transacoes === 1) throw new Prisma.PrismaClientKnownRequestError('duplicado', { code: 'P2002', clientVersion: 'teste' })
    return fn({
      eventoJornada: {
        findUnique: async () => etapa,
        findMany: async () => [{ etapa_id: 'e1' }],
        upsert: async (args: { create: { tipo_evento: string } }) => { upserts.push(args.create.tipo_evento) },
      },
      blocoJornada: { findMany: async () => [{ id: 'b1', ativo: true, obrigatorio: true, etapas: [{ id: 'e1', obrigatoria: true }] }] },
    })
  }
  const saida: { status?: number; corpo?: any } = {}
  const res: any = {
    status(s: number) { saida.status = s; return res },
    json(c: unknown) { saida.corpo = c; return res },
  }
  try {
    await registrarEventoTour({ body: { ...corpo } } as any, res)
  } finally {
    ;[db.tenant.findUnique, db.tourGuiado.findUnique, db.etapaJornada.findFirst, db.eventoTour.findUnique, db.$transaction] = originais
  }
  return { ...saida, upserts }
}

test('reenvio confirma etapa e progresso já gravados', async () => {
  const r = await reenviar(etapaGravada)
  assert.equal(r.status, 200)
  assert.deepEqual(r.corpo, { ok: true, deduplicado: true, etapa_concluida: true, bloco_concluido: true, jornada_concluida: true })
  assert.deepEqual(r.upserts, ['bloco_concluido', 'jornada_concluida'])
})

test('reenvio com outra execução de Jornada não confirma', async () => {
  const r = await reenviar({ ...etapaGravada, execucao_jornada_id: 'outra' })
  assert.equal(r.status, 409)
  assert.deepEqual(r.upserts, [])
})
