import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

// CAMP-AUD01 — confirmação de leitura já existente reaproveitada numa etapa de Jornada, contra PostgreSQL real.
// NÃO entra no `npm test`. Exige banco descartável e já migrado (cria fixtures próprias, prefixo "aud01"):
//   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel?connection_limit=10 npx tsx --test <este arquivo>

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('REF009_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
}

describe('CAMP-AUD01: confirmação de leitura em Jornada', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any
  let ctl: any
  const errOriginal = console.error

  const confirmar = async (extra: Record<string, unknown> = {}) => {
    const out: { code: number; body: any } = { code: 200, body: undefined }
    const res: any = { status(s: number) { out.code = s; return res }, json(b: unknown) { out.body = b; return res } }
    await ctl.registrarConfirmacao({ body: { public_key: 'pk-aud01', campanha_id: 'aud01-camp', usuario_id: 'u1', ...extra }, params: {}, query: {} }, res)
    return out
  }
  const ctx = (jornada: string, execucao: string) => ({
    __up_jornada: { jornada_id: `aud01-${jornada}`, bloco_id: `aud01-${jornada}-b`, etapa_id: `aud01-${jornada}-e`, execucao_jornada_id: execucao },
  })
  const linhas = (usuario_id: string) => prisma.confirmacaoLeitura.count({ where: { campanha_id: 'aud01-camp', usuario_id } })
  const eventos = (usuario_id: string, tipo_evento: string, execucao_jornada_id?: string) =>
    prisma.eventoJornada.count({ where: { usuario_id, tipo_evento, jornada_id: { startsWith: 'aud01-' }, ...(execucao_jornada_id ? { execucao_jornada_id } : {}) } })

  before(async () => {
    prisma = (await import('../lib/prisma')).default
    ctl = await import('./widget')
    await prisma.tenant.create({ data: { id: 'aud01-t', nome: 'aud01', slug: 'aud01', status: 'ACTIVE', public_key: 'pk-aud01' } })
    await prisma.tenant.create({ data: { id: 'aud01-outro', nome: 'aud01-outro', slug: 'aud01-outro', status: 'ACTIVE', public_key: 'pk-aud01-outro' } })
    await prisma.campanha.create({ data: {
      id: 'aud01-camp', tenant_id: 'aud01-t', slug: 'aud01-camp', nome_interno: 'aud01', titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp', tela: 'home',
      status: 'ATIVA', exige_confirmacao_leitura: true,
      regras: { create: [{ modo_identificacao: 'sistema_tela', tela: 'home', ordem: 0 }] },
    } })
    await prisma.sistema.create({ data: { id: 'aud01-crm', tenant_id: 'aud01-t', nome: 'CRM', slug: 'aud01-crm', identificador: 'crm' } })
    // j = válida; alheia = de outro tenant apontando para a mesma campanha; escopada = sistema diferente do da campanha.
    for (const [nome, tenant_id, sistema_id] of [['j', 'aud01-t', null], ['alheia', 'aud01-outro', null], ['escopada', 'aud01-t', 'aud01-crm']] as const) {
      await prisma.jornada.create({ data: {
        id: `aud01-${nome}`, tenant_id, slug: `aud01-${nome}`, titulo: nome, ativo: true, sistema_id,
        blocos: { create: [{ id: `aud01-${nome}-b`, titulo: 'B', ordem: 0, etapas: { create: [{ id: `aud01-${nome}-e`, titulo: 'E', tipo: 'campanha', campanha_id: 'aud01-camp', ordem: 0 }] } }] },
      } })
    }
    console.error = () => undefined
  })
  after(async () => { console.error = errOriginal; await prisma?.$disconnect() })

  test('avulsa e depois na jornada: 1 linha, etapa concluída uma vez por execução', async () => {
    const avulsa = await confirmar()
    assert.deepEqual([avulsa.code, avulsa.body.etapa_concluida], [201, false])
    assert.equal(await eventos('u1', 'etapa_concluida'), 0)

    const naJornada = await confirmar({ contexto: ctx('j', 'exec-1') })
    assert.deepEqual([naJornada.code, naJornada.body.etapa_concluida, naJornada.body.id], [201, true, avulsa.body.id])
    assert.deepEqual([naJornada.body.bloco_concluido, naJornada.body.jornada_concluida], [true, true])

    const repetidas = await Promise.all([1, 2, 3].map(() => confirmar({ contexto: ctx('j', 'exec-1') })))
    assert.deepEqual(repetidas.map(r => r.code), [201, 201, 201])
    assert.equal(await linhas('u1'), 1)
    for (const tipo of ['etapa_concluida', 'bloco_concluido', 'jornada_concluida']) assert.equal(await eventos('u1', tipo, 'exec-1'), 1, tipo)

    const outraExecucao = await confirmar({ contexto: ctx('j', 'exec-2') })
    assert.deepEqual([outraExecucao.code, outraExecucao.body.etapa_concluida], [201, true])
    assert.equal(await eventos('u1', 'etapa_concluida', 'exec-2'), 1)
    assert.equal(await eventos('u1', 'etapa_concluida'), 2)
    assert.equal(await linhas('u1'), 1)

    const semContexto = await confirmar()
    assert.deepEqual([semContexto.code, semContexto.body.etapa_concluida], [201, false])
    assert.equal(await eventos('u1', 'etapa_concluida'), 2)
  })

  test('contexto de outro tenant ou de outro sistema → 400, sem linha nova nem evento', async () => {
    for (const jornada of ['alheia', 'escopada']) {
      // usuário novo: a confirmação criada na transação é revertida
      assert.equal((await confirmar({ usuario_id: 'u2', contexto: ctx(jornada, 'exec-x') })).code, 400, jornada)
      // usuário que já confirmou: recusa igual, preservando a linha existente
      assert.equal((await confirmar({ contexto: ctx(jornada, 'exec-x') })).code, 400, jornada)
    }
    assert.equal(await linhas('u2'), 0)
    assert.equal(await linhas('u1'), 1)
    assert.equal(await eventos('u1', 'etapa_concluida', 'exec-x') + await eventos('u2', 'etapa_concluida'), 0)
  })

  test('chave pública de outro tenant → 404; sem usuario_id → 400; nada gravado', async () => {
    assert.equal((await confirmar({ usuario_id: 'u3', public_key: 'pk-aud01-outro', contexto: ctx('j', 'exec-3') })).code, 404)
    assert.equal((await confirmar({ usuario_id: undefined, contexto: ctx('j', 'exec-3') })).code, 400)
    assert.equal(await linhas('u3'), 0)
    assert.equal(await prisma.eventoJornada.count({ where: { execucao_jornada_id: 'exec-3' } }), 0)
  })
})
