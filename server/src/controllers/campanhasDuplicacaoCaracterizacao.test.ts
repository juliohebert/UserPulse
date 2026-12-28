import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import router from '../routes/campanhas'
import { duplicar } from './campanhas'

// REF-010 — CARACTERIZAÇÃO de POST /api/campanhas/:id/duplicar (ARQ-002/M7), escrita ANTES de extrair o
// fluxo de controllers/campanhas.ts. Fixa status, corpo e todas as operações Prisma na ORDEM, com os
// argumentos exatos (inclusive DbNull x JsonNull). Sem banco; atomicidade em campanhasDuplicacao.pgitest.ts.
// Regerar SÓ se a regra mudar: CARACTERIZACAO_GERAR=1 npx tsx --test <este arquivo>
// BUG-001: o golden foi regerado UMA vez, só porque a duplicação passou a rodar numa transação com advisory lock;
// a sequência de consultas e argumentos, o status e o corpo são os mesmos (prova no PR).

const AGORA = new Date('2026-07-10T12:00:00.000Z')
const p = prisma as any
const salvos: Record<string, unknown> = {}
const errOriginal = console.error
beforeEach(() => { mock.timers.enable({ apis: ['Date'], now: AGORA }); salvos.campanha = p.campanha; salvos.$transaction = p.$transaction; salvos.$executeRaw = p.$executeRaw; console.error = () => undefined })
afterEach(() => { mock.timers.reset(); console.error = errOriginal; for (const m of ['campanha', '$transaction', '$executeRaw']) Object.defineProperty(p, m, { value: salvos[m], configurable: true, writable: true }) })

const serial = (v: unknown) => JSON.stringify(v, function (this: any, k, x) {
  const bruto = this[k]
  if (bruto === Prisma.DbNull) return 'DbNull'
  if (bruto === Prisma.JsonNull) return 'JsonNull'
  if (bruto instanceof Date) return `D:${bruto.toISOString()}`
  return x === undefined ? '__undef__' : x
})

const RICH = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'oi' }] }] }
// Todo campo com valor próprio e distinto do default, para que cópia x reinício fique visível.
const CHEIA: Record<string, any> = {
  id: 'orig', tenant_id: 'tenantA', slug: 'camp-orig', nome_interno: 'Promo de Verão!', titulo: 'T', subtitulo: 'Sub', descricao: 'D', descricao_rich: RICH, tipo: 'melhoria',
  sistema: 'erp', tela: 'agenda', imagem_url: 'img', icone_url: 'ico', video_url: 'vid', texto_botao: 'Ir', url_botao: 'https://x.invalid', feedback_habilitado: false, modo_navegacao: 'SLIDES',
  modo_exibicao: 'destaque_elemento', gatilho: 'apos_evento', evento: 'salvou', modo_identificacao: 'data_cy', data_cy: 'btn', url_contem: '/p', atraso_ms: 1500, mostrar_uma_vez: true,
  prioridade: 7, ordem: 3, ativo: true, status: 'ATIVA', data_inicio: new Date('2026-07-01T00:00:00Z'), data_fim: new Date('2026-08-01T00:00:00Z'), pergunta_feedback: 'P?',
  observacao_obrigatoria: true, observacao_categorias: { promotor: { habilitado: true, mensagem: 'm' } }, exige_confirmacao_leitura: true, permitir_fechar_modal: false,
  intervalo_reexibicao_dias: 4, politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: 9, encerrar_apos_evento: true, evento_conclusao: 'fim', categoria: 'CAT',
  tipo_avaliacao_feedback: 'csat', segmentar_cliente_ids: ['c1'], segmentar_unidade_ids: ['u1'], segmentar_perfis: ['MEDICO'], segmentar_usuario_tipos: ['COMUM'],
  segmentar_estados: ['PB'], segmentar_dominios: ['x.com'], criado_em: new Date('2026-01-01T00:00:00Z'), atualizado_em: new Date('2026-02-01T00:00:00Z'),
  destaques: [
    { id: 'd1', tenant_id: 'tenantA', campanha_id: 'orig', ordem: 1, data_cy: 'a', texto_badge: 'N', titulo: 'A', descricao: 'da', texto_botao: 'b', url_botao: 'u', ativo: true },
    { id: 'd2', tenant_id: 'tenantA', campanha_id: 'orig', ordem: 2, data_cy: 'b', texto_badge: null, titulo: 'B', descricao: null, texto_botao: null, url_botao: null, ativo: true },
  ],
  conteudos: [
    { id: 'k1', tenant_id: 'tenantA', campanha_id: 'orig', ordem: 1, titulo: 'K1', descricao: 'd1', descricao_rich: RICH, imagem_url: 'i', video_url: null, texto_botao: 't', url_botao: 'u' },
    { id: 'k2', tenant_id: 'tenantA', campanha_id: 'orig', ordem: 2, titulo: 'K2', descricao: 'd2', descricao_rich: null, imagem_url: null, video_url: 'v', texto_botao: null, url_botao: null },
  ],
  regras: [
    { id: 'r1', campanha_id: 'orig', modo_identificacao: 'data_cy', tela: null, url_contem: null, data_cy: 'btn', ordem: 0 },
    { id: 'r2', campanha_id: 'orig', modo_identificacao: 'url_contem', tela: null, url_contem: '/q', data_cy: null, ordem: 1 },
  ],
}
const NULA = { ...CHEIA, subtitulo: null, descricao_rich: null, observacao_categorias: null, evento: null, data_inicio: null, data_fim: null, destaques: [], conteudos: [], regras: [] }
const TRIAL = { id: 'p', eh_plano_trial: true, limite_campanhas_ativas: 2 }
const PAGO = { id: 'p', eh_plano_trial: false, limite_campanhas_ativas: 1 }
const DOWN = { plano: { id: 'g', eh_plano_trial: true, limite_campanhas_ativas: 50 }, plano_downgrade: { id: 's', eh_plano_trial: false, limite_campanhas_ativas: 2 }, plano_downgrade_id: 's', downgrade_efetivar_em: new Date('2026-09-01'), downgrade_valor_origem: 100, downgrade_valor_destino: 50 }

interface Cenario { nome: string; original?: any; tenant?: Record<string, unknown>; total?: number; slugsOcupados?: string[]; falha?: 'busca' | 'contagem' | 'slug' | 'create' }
const CENARIOS: Cenario[] = [
  { nome: 'copia completa' },
  { nome: 'campos nulos e sem itens; regra sintetizada das colunas legadas', original: NULA },
  { nome: 'só destaques', original: { ...CHEIA, conteudos: [] } },
  { nome: 'só conteúdos', original: { ...CHEIA, destaques: [] } },
  { nome: 'slug ocupado duas vezes', slugsOcupados: ['copia-de-promo-de-verao', 'copia-de-promo-de-verao-1'] },
  { nome: 'trial abaixo do limite', tenant: { plano: TRIAL }, total: 1 },
  { nome: 'trial no limite', tenant: { plano: TRIAL }, total: 2 },
  { nome: 'plano pago no limite não conta', tenant: { plano: PAGO }, total: 99 },
  { nome: 'downgrade agendado vale o menor limite', tenant: DOWN, total: 2 },
  { nome: 'tenant SUSPENDED', tenant: { status: 'SUSPENDED' } },
  { nome: 'tenant CANCELED', tenant: { status: 'CANCELED' } },
  { nome: 'tenant EXPIRED é bloqueado', tenant: { status: 'EXPIRED' } },
  { nome: 'inexistente ou de outro tenant', original: null },
  { nome: 'falha na busca', falha: 'busca' },
  { nome: 'falha na contagem', tenant: { plano: TRIAL }, falha: 'contagem' },
  { nome: 'falha no slug', falha: 'slug' },
  { nome: 'falha no create', falha: 'create' },
]

async function executar(c: Cenario) {
  const chamadas: Array<[string, unknown]> = []
  p.campanha = {
    findFirst: async (args: any) => {
      chamadas.push(['findFirst', args])
      const porSlug = args.where.slug !== undefined
      if (c.falha === (porSlug ? 'slug' : 'busca')) throw new Error('falha')
      if (porSlug) return c.slugsOcupados?.includes(args.where.slug) ? { id: 'outra' } : null
      return c.original === undefined ? CHEIA : c.original
    },
    count: async (args: unknown) => { chamadas.push(['count', args]); if (c.falha === 'contagem') throw new Error('falha'); return c.total ?? 0 },
    create: async (args: any) => { chamadas.push(['create', args]); if (c.falha === 'create') throw new Error('falha'); return { id: 'copia', slug: args.data.slug } },
  }
  // BUG-001: a duplicação roda numa transação com advisory lock por tenant; ambos entram na sequência registrada.
  // OPS-001: o set_config do lock_timeout (e a leitura do valor anterior) não é operação de negócio — só o advisory
  // lock segue registrado, como antes, para que o golden continue provando a mesma sequência de negócio.
  p.$queryRaw = async () => [{ valor: '0' }]
  p.$executeRaw = async (...args: any[]) => { if (String(args[0].join('?')).includes('pg_advisory_xact_lock')) chamadas.push(['$executeRaw', args]); return 0 }
  p.$transaction = async (fn: any) => {
    chamadas.push(['$tx', 'begin'])
    try { const r = await fn(p); chamadas.push(['$tx', 'commit']); return r } catch (e) { chamadas.push(['$tx', 'rollback']); throw e }
  }
  const out: { code: number; body: any } = { code: 200, body: undefined }
  const res: any = { status(s: number) { out.code = s; return res }, json(b: unknown) { out.body = b; return res } }
  const tenant = { id: 'tenantA', status: 'ACTIVE', licenca_fim: null, trial_fim: null, plano: null, plano_downgrade: null, plano_downgrade_id: null, downgrade_efetivar_em: null, downgrade_valor_origem: null, downgrade_valor_destino: null, ...c.tenant }
  await duplicar({ params: { id: 'orig' }, body: { tenant_id: 'tenantB' }, adminUser: { tenant_id: 'tenantA', tenant } } as any, res)
  return { ...out, chamadas }
}

describe('duplicar: status, corpo e operações Prisma idênticos', () => {
  test(`${CENARIOS.length} cenários`, async () => {
    const saida = []
    for (const c of CENARIOS) saida.push([c.nome, await executar(c)])
    const h = createHash('sha256').update(serial(saida)).digest('hex')
    if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN ${h}${saida.map(([n, r]: any) => `\n${r.code} ${n} ${r.chamadas.map((x: any) => x[0]).join(',')}`).join('')}`)
    assert.equal(h, GOLDEN)
  })

  test('SEC-CTA-01: original com URL inválida (legado, destaque ou conteúdo) não é copiado', async () => {
    const ruins = [
      { ...CHEIA, url_botao: 'javascript:marcador' },
      { ...CHEIA, video_url: 'mailto:a@exemplo.com' },
      { ...CHEIA, destaques: [{ ...CHEIA.destaques[0], url_botao: 'javascript:marcador' }] },
      { ...CHEIA, conteudos: [{ ...CHEIA.conteudos[0], video_url: 'javascript:marcador' }] },
    ]
    for (const original of ruins) {
      const r = await executar({ nome: 'url inválida', original })
      assert.equal(r.code, 400)
      assert.match(r.body.erro, /^Não foi possível duplicar/)
      assert.doesNotMatch(r.body.erro, /marcador|exemplo/)
      assert.equal(r.chamadas.some(c => c[0] === 'create'), false)
      assert.deepEqual(r.chamadas[r.chamadas.length - 1], ['$tx', 'rollback'])
    }
  })

  test('todo campo do modelo é copiado, reiniciado ou deliberadamente deixado de fora', async () => {
    const r = await executar({ nome: 'x' })
    const data = (r.chamadas.find(x => x[0] === 'create')![1] as any).data
    const campos = (m: string) => Prisma.dmmf.datamodel.models.find(x => x.name === m)!.fields.filter(f => f.kind !== 'object').map(f => f.name)
    const fora = (m: string, obj: object) => campos(m).filter(f => !(f in obj))
    // categoria e tipo_avaliacao_feedback NÃO são copiados hoje (nenhuma tela grava esses campos); a cópia
    // recebe o default do banco. Se um dia passarem a ser editáveis, este teste obriga a decidir.
    assert.deepEqual(fora('Campanha', data), ['id', 'categoria', 'tipo_avaliacao_feedback', 'criado_em', 'atualizado_em'])
    assert.deepEqual(fora('CampanhaDestaqueItem', data.destaques.create[0]), ['id', 'campanha_id', 'criado_em', 'atualizado_em'])
    assert.deepEqual(fora('CampanhaConteudoItem', data.conteudos.create[0]), ['id', 'campanha_id', 'criado_em', 'atualizado_em'])
    assert.deepEqual([data.status, data.ativo, data.data_inicio, data.data_fim, data.tenant_id, data.nome_interno, data.slug], ['RASCUNHO', false, null, null, 'tenantA', 'Cópia de Promo de Verão!', 'copia-de-promo-de-verao'])
    const reiniciados = ['tenant_id', 'slug', 'nome_interno', 'status', 'ativo', 'data_inicio', 'data_fim']
    for (const f of campos('Campanha')) if (f in data && !reiniciados.includes(f)) assert.deepEqual(data[f], CHEIA[f], f)
  })

  test('isolamento e RBAC: busca pelo tenant da sessão; a rota exige escrita de conteúdo', async () => {
    const r = await executar({ nome: 'x', original: null })
    assert.deepEqual([r.code, r.body, (r.chamadas[0][1] as any).where], [404, { erro: 'Campanha não encontrada.' }, { id: 'orig', tenant_id: 'tenantA' }])
    const camada = (router as any).stack.find((l: any) => l.route?.path === '/:id/duplicar')
    const [guard, handler] = camada.route.stack.map((s: any) => s.handle)
    assert.equal(camada.route.stack.length, 2)
    assert.equal(handler, duplicar)
    let code = 0
    guard({ adminUser: { role: 'VIEWER', permissoes_personalizadas: false, permissoes: [] } }, { status: (s: number) => { code = s; return { json: () => undefined } } }, () => assert.fail('passou'))
    assert.equal(code, 403)
  })
})

const GOLDEN = 'f1240361f43fa96cb83af8bf10715d85663e8c139325acf62b613251ab8206ff'
