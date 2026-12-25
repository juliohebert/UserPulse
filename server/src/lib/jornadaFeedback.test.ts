import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'
import {
  chaveFeedbackJornada, estadoFeedbackPorJornada, filtroEventosProgressoJornada, registrarFeedbackJornada,
  resumirFeedbackJornada, usuarioIdFeedback, valorFeedbackDoContexto,
} from './jornadaFeedback'

// JORNADA-E04 — regras de negócio do feedback da Jornada (sem banco). Unique/transação reais: PG descartável, em separado.
type Evento = { jornada_id: string; tipo_evento: string; usuario_id: string; chave_idempotencia?: string; contexto?: unknown }

// Banco em memória que imita o unique (jornada_id, chave_idempotencia): o 2º create da mesma chave lança P2002.
function dbFalso(iniciais: Evento[] = []) {
  const eventos = [...iniciais]
  return {
    eventos,
    db: {
      eventoJornada: {
        findFirst: async ({ where }: any) => eventos.find(e => e.jornada_id === where.jornada_id && e.usuario_id === where.usuario_id && e.tipo_evento === where.tipo_evento) ?? null,
        findUnique: async ({ where }: any) => {
          const { jornada_id, chave_idempotencia } = where.jornada_id_chave_idempotencia
          return eventos.find(e => e.jornada_id === jornada_id && e.chave_idempotencia === chave_idempotencia) ?? null
        },
        create: async ({ data }: any) => {
          await Promise.resolve() // cede o turno: duas chamadas "simultâneas" disputam o unique
          if (eventos.some(e => e.jornada_id === data.jornada_id && e.chave_idempotencia === data.chave_idempotencia)) {
            throw new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'teste' })
          }
          eventos.push(data)
          return data
        },
      },
    } as any,
  }
}
const CONCLUIDA: Evento = { jornada_id: 'j1', tipo_evento: 'jornada_concluida', usuario_id: 'u1' }

describe('feedback da Jornada (E04)', () => {
  test('contexto aceita só { feedback_valor } com um dos 3 valores; nada além disso é copiado', () => {
    assert.equal(valorFeedbackDoContexto({ feedback_valor: 'muito_util' }), 'muito_util')
    for (const ruim of [{ feedback_valor: 'otimo' }, { feedback_valor: 'ajudou', comentario: 'oi' }, { feedback_valor: 'ajudou', cliente_id: 'c' }, {}, null, 'ajudou', ['ajudou'], { feedback_valor: 5 }]) {
      assert.equal(valorFeedbackDoContexto(ruim), null, JSON.stringify(ruim))
    }
  })

  test('identidade como nos demais eventos: string não vazia ou número finito, preservada sem trim; vazio/inválido rejeita', () => {
    assert.equal(usuarioIdFeedback(' u1 '), ' u1 ')
    assert.equal(usuarioIdFeedback(42), '42')
    for (const ruim of ['', '   ', NaN, Infinity, null, undefined, {}, ['u'], true]) assert.equal(usuarioIdFeedback(ruim), null)
  })

  test('chave derivada: determinística por usuário, sem o usuário em claro', () => {
    assert.equal(chaveFeedbackJornada('u1'), chaveFeedbackJornada('u1'))
    assert.notEqual(chaveFeedbackJornada('u1'), chaveFeedbackJornada('u2'))
    assert.ok(!chaveFeedbackJornada('usuario-secreto').includes('usuario-secreto'))
  })

  test('só avalia após conclusão registrada no servidor; sem ela nada é gravado', async () => {
    const { db, eventos } = dbFalso()
    assert.deepEqual(await registrarFeedbackJornada(db, { jornadaId: 'j1', usuarioId: 'u1', valor: 'ajudou' }), { status: 409, codigo: 'jornada_nao_concluida', erro: 'Conclua a jornada antes de avaliar.' })
    assert.equal(eventos.length, 0)
    // conclusão de OUTRO usuário/jornada não vale
    const outro = dbFalso([{ ...CONCLUIDA, usuario_id: 'u2' }, { ...CONCLUIDA, jornada_id: 'j2' }])
    assert.equal((await registrarFeedbackJornada(outro.db, { jornadaId: 'j1', usuarioId: 'u1', valor: 'ajudou' })).status, 409)
  })

  test('1 resposta por usuário+jornada: repetição igual → 200 deduplicada; diferente → 409 sem sobrescrever', async () => {
    const { db, eventos } = dbFalso([CONCLUIDA])
    const primeira = await registrarFeedbackJornada(db, { jornadaId: 'j1', usuarioId: 'u1', valor: 'ajudou' })
    assert.deepEqual(primeira, { status: 201, deduplicado: false, valor: 'ajudou' })
    assert.deepEqual(await registrarFeedbackJornada(db, { jornadaId: 'j1', usuarioId: 'u1', valor: 'ajudou' }), { status: 200, deduplicado: true, valor: 'ajudou' })
    // conflito distinguível: já votou → código estável + valor anterior autoritativo (sem PII), nada sobrescrito
    const conflito = await registrarFeedbackJornada(db, { jornadaId: 'j1', usuarioId: 'u1', valor: 'muito_util' })
    assert.equal(conflito.status, 409)
    assert.ok(conflito.status === 409 && conflito.codigo === 'feedback_ja_registrado' && conflito.valorAnterior === 'ajudou')
    const feedbacks = eventos.filter(e => e.tipo_evento === 'feedback_jornada')
    assert.equal(feedbacks.length, 1)
    assert.deepEqual(feedbacks[0].contexto, { feedback_valor: 'ajudou' }) // só o valor validado; nada de contexto do cliente
    assert.equal(feedbacks[0].chave_idempotencia, chaveFeedbackJornada('u1'))
  })

  test('concorrência: o unique decide — valores diferentes dão 1×201 e 1×409; iguais dão 201 e 200; outro usuário não conflita', async () => {
    const dif = dbFalso([CONCLUIDA])
    const rs = await Promise.all([
      registrarFeedbackJornada(dif.db, { jornadaId: 'j1', usuarioId: 'u1', valor: 'ajudou' }),
      registrarFeedbackJornada(dif.db, { jornadaId: 'j1', usuarioId: 'u1', valor: 'nao_ajudou' }),
    ])
    assert.deepEqual(rs.map(r => r.status).sort(), [201, 409])
    assert.equal(dif.eventos.filter(e => e.tipo_evento === 'feedback_jornada').length, 1)

    const igual = dbFalso([CONCLUIDA])
    const mesmos = await Promise.all([1, 2, 3].map(() => registrarFeedbackJornada(igual.db, { jornadaId: 'j1', usuarioId: 'u1', valor: 'muito_util' })))
    assert.deepEqual(mesmos.map(r => r.status).sort(), [200, 200, 201])
    assert.equal(igual.eventos.filter(e => e.tipo_evento === 'feedback_jornada').length, 1)

    const dois = dbFalso([CONCLUIDA, { ...CONCLUIDA, usuario_id: 'u2' }])
    const ambos = await Promise.all(['u1', 'u2'].map(u => registrarFeedbackJornada(dois.db, { jornadaId: 'j1', usuarioId: u, valor: 'ajudou' })))
    assert.deepEqual(ambos.map(r => r.status), [201, 201])
  })

  test('GET público: sem jornada habilitada a consulta é a antiga; com habilitadas só elas ganham os 2 tipos extras', () => {
    assert.deepEqual(filtroEventosProgressoJornada('u1', ['a', 'b'], []), { usuario_id: 'u1', jornada_id: { in: ['a', 'b'] }, tipo_evento: { in: ['etapa_concluida', 'etapa_pulada'] } })
    const com = filtroEventosProgressoJornada('u1', ['a', 'b'], ['b']) as any
    assert.equal(com.usuario_id, 'u1')
    assert.deepEqual(com.OR[0], { jornada_id: { in: ['a', 'b'] }, tipo_evento: { in: ['etapa_concluida', 'etapa_pulada'] } })
    assert.deepEqual(com.OR[1], { jornada_id: { in: ['b'] }, tipo_evento: { in: ['jornada_concluida', 'feedback_jornada'] } })
  })

  test('sinal autoritativo: pode avaliar só se concluída e ainda sem resposta; resposta mostra o valor; desabilitadas ignoradas', () => {
    const eventos = [
      { jornada_id: 'a', tipo_evento: 'jornada_concluida', contexto: null },
      { jornada_id: 'b', tipo_evento: 'jornada_concluida', contexto: null },
      { jornada_id: 'b', tipo_evento: 'feedback_jornada', contexto: { feedback_valor: 'ajudou' } },
      { jornada_id: 'd', tipo_evento: 'jornada_concluida', contexto: null }, // não habilitada: ignorada
      { jornada_id: 'e', tipo_evento: 'feedback_jornada', contexto: { feedback_valor: 'inventado' } },
    ]
    const estado = estadoFeedbackPorJornada(eventos, ['a', 'b', 'c', 'e'])
    assert.deepEqual(estado.get('a'), { pode_avaliar: true, valor: null })
    assert.deepEqual(estado.get('b'), { pode_avaliar: false, valor: 'ajudou' })
    assert.deepEqual(estado.get('c'), { pode_avaliar: false, valor: null }) // não concluiu
    assert.deepEqual(estado.get('e'), { pode_avaliar: false, valor: null }) // valor fora da allowlist nunca conta
    assert.equal(estado.has('d'), false)
  })

  test('resumo do painel: 3 valores sempre presentes, só allowlist conta, vazio = total 0', () => {
    assert.deepEqual(resumirFeedbackJornada([]), {
      total: 0,
      por_valor: [
        { valor: 'nao_ajudou', rotulo: 'Não ajudou', total: 0 },
        { valor: 'ajudou', rotulo: 'Ajudou', total: 0 },
        { valor: 'muito_util', rotulo: 'Muito útil', total: 0 },
      ],
    })
    const r = resumirFeedbackJornada([{ valor: 'ajudou', total: 2 }, { valor: 'muito_util', total: 1 }, { valor: 'lixo', total: 9 }, { valor: null, total: 4 }])
    assert.equal(r.total, 3)
    assert.deepEqual(r.por_valor.map(i => i.total), [0, 2, 1])
  })
})
