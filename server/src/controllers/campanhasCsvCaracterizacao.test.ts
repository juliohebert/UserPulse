// Fuso fixo ANTES de qualquer Date: data_fim usa setHours (fuso do processo) e entra nos argumentos do Prisma.
process.env.TZ = 'America/Sao_Paulo'

import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import prisma from '../lib/prisma'
import router from '../routes/campanhas'
import { exportarRespostasCSV } from './campanhas'

// REF-008 — CARACTERIZAÇÃO da exportação CSV de respostas (ARQ-002/M7c), escrita ANTES de extrair a
// preparação/serialização de controllers/campanhas.ts. Exercita só o handler: status, headers,
// bytes do arquivo e todas as operações Prisma com seus argumentos. Sem banco, dados sintéticos.
// CSV_DUMP_DIR=<pasta> grava o corpo de cada cenário para comparação byte a byte (cmp/diff).
// SEC-001 regerou os hashes dos cenários com prefixos = + - @ (só acrescentam apóstrofo).
// Regerar os hashes SÓ se o arquivo exportado mudar de propósito:
//   CARACTERIZACAO_GERAR=1 npx tsx --test src/controllers/campanhasCsvCaracterizacao.test.ts

const sha = (v: string) => createHash('sha256').update(v).digest('hex')
const p = prisma as any
const MODELOS = ['campanha', 'feedback', 'confirmacaoLeitura']
const salvos: Record<string, unknown> = {}
const errOriginal = console.error
beforeEach(() => { for (const m of MODELOS) salvos[m] = p[m]; console.error = () => undefined })
afterEach(() => {
  console.error = errOriginal
  for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true })
})

interface Banco { campanha?: any; feedbacks?: any[]; confirmacoes?: any[]; erro?: 'campanha' | 'feedback' | 'confirmacaoLeitura' }
async function exportar(query: Record<string, unknown>, banco: Banco = {}) {
  const chamadas: Array<{ op: string; args: any }> = []
  const op = (modelo: string, metodo: string, valor: () => unknown) => ({
    [metodo]: async (args: any) => {
      chamadas.push({ op: `${modelo}.${metodo}`, args })
      if (banco.erro === modelo) throw new Error('falha')
      return valor()
    },
  })
  p.campanha = op('campanha', 'findFirst', () => (banco.campanha === undefined ? { id: 'c1', titulo: 'Campanha; "Ação"' } : banco.campanha))
  p.feedback = op('feedback', 'findMany', () => banco.feedbacks ?? FEEDBACKS)
  p.confirmacaoLeitura = op('confirmacaoLeitura', 'findMany', () => banco.confirmacoes ?? CONFIRMACOES)

  const out: { code: number; headers: Array<[string, string]>; body: any } = { code: 200, headers: [], body: undefined }
  const res: any = {
    status(c: number) { out.code = c; return res },
    setHeader(k: string, v: string) { out.headers.push([k, v]); return res },
    send(b: unknown) { out.body = b; return res },
    json(b: unknown) { out.body = b; return res },
  }
  await exportarRespostasCSV({ params: { id: 'c1' }, query, adminUser: { tenant_id: 'tenantA' } } as any, res)
  return { ...out, chamadas }
}

const quando = (dia: number, hora = 12) => new Date(Date.UTC(2026, 6, dia, hora, 5, 9))
const ctx = (extra: Record<string, unknown> = {}) => ({
  cliente_id: 'cl1', cliente_nome: 'Cliente Um', unidade_id: 'u1', unidade_nome: 'Unidade Um', Perfil: 'MEDICO', usuario_tipo: 'COMUM', Estado: 'PB', ...extra,
})
const fb = (id: string, extra: Record<string, unknown> = {}) => ({
  id, criado_em: quando(5), usuario_id: `user-${id}`, usuario_nome: `Nome ${id}`, usuario_email: `${id}@x.invalid`,
  nota: 10, observacao: 'ok', telefone_contato: null, contexto: ctx(), ...extra,
})
const cf = (id: string, extra: Record<string, unknown> = {}) => ({
  id, criado_em: quando(4), usuario_id: `user-${id}`, usuario_nome: `Nome ${id}`, usuario_email: `${id}@x.invalid`, contexto: ctx(), ...extra,
})

const FEEDBACKS = [
  fb('f1', { criado_em: quando(10, 2), observacao: 'ponto;e vírgula', telefone_contato: '(83) 90000-0000', usuario_nome: 'João "Jô" D\'Ávila' }),
  fb('f2', { criado_em: quando(9), nota: 8, observacao: 'linha1\nlinha2', usuario_nome: 'só\rCR', contexto: ctx({ cliente_id: 'cl2', cliente_nome: 'Cliente Dois', Perfil: 'GERENTE', Estado: 'PE' }) }),
  fb('f3', { criado_em: quando(8), nota: 0, observacao: 'crlf\r\nfim\ttab, vírgula 😀 中', telefone_contato: '   ', contexto: ctx({ unidade_nome: undefined, unidade_id: 'u2', clinica_nome: 'Clínica Dois', usuario_nome: 'Apelido Ctx', usuario_email: 'ctx@x.invalid' }) }),
  fb('f4', { criado_em: quando(7), nota: 7, usuario_id: null, usuario_nome: null, usuario_email: null, observacao: null, contexto: null }),
  fb('f5', { criado_em: quando(6), nota: 6, usuario_nome: '', observacao: '', contexto: ctx({ usuario_tipo: 'SUPER_USUARIO', cliente_nome: '' }) }),
  fb('f6', { criado_em: quando(5), nota: 9, observacao: '=1+1', usuario_nome: '+soma', usuario_email: '@x', telefone_contato: '-5', contexto: ['lista'] }),
  fb('f7', { criado_em: quando(4), nota: null, contexto: 'texto', observacao: ' espaços ' }),
  fb('f8', { criado_em: quando(3), nota: 5, contexto: { cliente_id: 123, cliente_nome: false, unidade_id: 0, unidade_nome: { a: 1 }, Perfil: ['A', 'B'], Estado: null } }),
]
const CONFIRMACOES = [
  cf('c1', { usuario_id: 'user-f1' }), // já tem feedback: não vira linha e marca "Sim" no feedback
  cf('c2', { criado_em: quando(9) }), // mesmo instante de f2: feedback vem antes
  cf('c3', { criado_em: quando(11), usuario_id: null, usuario_nome: null, usuario_email: null, contexto: null }),
  cf('c4', { criado_em: quando(2), contexto: ctx({ usuario_tipo: 'SUPER_USUARIO' }) }),
  cf('c5', { criado_em: quando(1), usuario_nome: 'Maria; Só Confirmou', contexto: ctx({ unidade_nome: '', clinica_nome: 'Clínica Dois', cliente_id: 'cl2', cliente_nome: 'Cliente Dois', Perfil: 'GERENTE', Estado: 'PE', usuario_nome: 'Apelido Conf' }) }),
]

const CENARIOS: Array<[string, Record<string, unknown>, Banco?]> = [
  ['sem filtros', {}],
  ['inclui super usuario true', { incluir_super_usuario: 'true' }],
  ['inclui super usuario 1', { incluir_super_usuario: '1' }],
  ['inclui super usuario outro valor', { incluir_super_usuario: 'sim' }],
  ['data_inicio', { data_inicio: '2026-07-03' }],
  ['data_fim', { data_fim: '2026-07-08' }],
  ['periodo', { data_inicio: ' 2026-07-01T00:00:00.000Z ', data_fim: '2026-07-31' }],
  ['cliente_id', { cliente_id: 'cl2' }],
  ['cliente_nome', { cliente_nome: 'Cliente Um' }],
  ['unidade_id', { unidade_id: 'u2' }],
  ['unidade_nome com fallback clinica', { unidade_nome: 'Clínica Dois' }],
  ['perfil', { perfil: 'GERENTE' }],
  ['usuario_tipo', { usuario_tipo: 'COMUM' }],
  ['usuario_tipo super sem incluir', { usuario_tipo: 'SUPER_USUARIO' }],
  ['estado', { estado: 'PE' }],
  ['nota zero', { nota: '0' }],
  ['nota não numérica', { nota: 'abc' }],
  ['nps promotor', { nps: 'Promotor' }],
  ['nps neutro', { nps: 'Neutro' }],
  ['nps detrator', { nps: 'Detrator' }],
  ['nps desconhecido', { nps: 'Outro' }],
  ['tem_telefone sim', { tem_telefone: 'sim' }],
  ['tem_telefone nao', { tem_telefone: 'nao' }],
  ['busca nome no contexto', { busca: 'APELIDO' }],
  ['busca comentario', { busca: 'vírgula' }],
  ['busca telefone', { busca: '90000' }],
  ['busca sem resultado', { busca: 'zzz' }],
  ['filtros combinados', { perfil: 'MEDICO', estado: 'PB', nps: 'Promotor', tem_telefone: 'sim' }],
  ['query não string é ignorada', { perfil: ['GERENTE'], nota: 5, busca: { a: 1 } }],
  ['sem respostas', {}, { feedbacks: [], confirmacoes: [] }],
  ['titulo com quebra', {}, { campanha: { id: 'c1', titulo: 'a\nb' }, feedbacks: [fb('t')], confirmacoes: [] }],
  ['titulo nulo', {}, { campanha: { id: 'c1', titulo: null }, feedbacks: [fb('t')], confirmacoes: [] }],
  ['campanha inexistente ou de outro tenant', {}, { campanha: null }],
  ['erro na campanha', {}, { erro: 'campanha' }],
  ['erro no feedback', {}, { erro: 'feedback' }],
  ['erro na confirmacao', {}, { erro: 'confirmacaoLeitura' }],
  ['data inválida chega ao Prisma', { data_inicio: 'xx' }],
]

describe('exportação CSV de respostas: status, headers, bytes e consultas idênticos', () => {
  test(`${CENARIOS.length} cenários`, async () => {
    const hashes: Record<string, string> = {}
    for (const [nome, query, banco] of CENARIOS) {
      const r = await exportar(query, banco)
      hashes[nome] = sha(JSON.stringify(r))
      const dir = process.env.CSV_DUMP_DIR
      if (dir) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `${nome}.out`), typeof r.body === 'string' ? r.body : JSON.stringify(r.body), 'utf8') }
    }
    if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN ${JSON.stringify(hashes)}`)
    assert.deepEqual(hashes, GOLDEN)
  })

  test('formato legível: BOM, ";", CRLF, aspas, datas em São Paulo e headers', async () => {
    const r = await exportar({}, { campanha: { id: 'c1', titulo: 'T' }, feedbacks: [fb('a', { criado_em: quando(10, 2), observacao: 'diz "oi";\ntchau', nota: 0, telefone_contato: null })], confirmacoes: [] })
    assert.equal(r.body,
      '\uFEFFCampanha;Data/Hora;Usuário ID;Usuário;E-mail;Cliente ID;Cliente;Unidade ID;Unidade;Perfil;Tipo de usuário;Estado;Nota;Comentário;Telefone;Confirmação de leitura\r\n' +
      'T;09/07/2026, 23:05:09;user-a;Nome a;a@x.invalid;cl1;Cliente Um;u1;Unidade Um;MEDICO;COMUM;PB;0;"diz ""oi"";\ntchau";;Não')
    assert.deepEqual(r.headers, [['Content-Type', 'text/csv; charset=utf-8'], ['Content-Disposition', 'attachment; filename="respostas-c1.csv"']])
  })

  test('período: instantes ISO são preservados; data sem hora segue valendo o dia inteiro', async () => {
    const casos: Array<[Record<string, string>, { gte?: string; lte?: string } | undefined]> = [
      // "Hoje" 01/01/2027 num navegador UTC−03
      [{ data_inicio: '2027-01-01T03:00:00.000Z', data_fim: '2027-01-02T02:59:59.999Z' }, { gte: '2027-01-01T03:00:00.000Z', lte: '2027-01-02T02:59:59.999Z' }],
      // períodos parciais: só início; só fim (custom envia 23:59:59 sem milissegundos)
      [{ data_inicio: '2027-01-01T03:00:00.000Z' }, { gte: '2027-01-01T03:00:00.000Z' }],
      [{ data_fim: '2027-01-02T02:59:59.000Z' }, { lte: '2027-01-02T02:59:59.000Z' }],
      // legado: fuso do processo (America/Sao_Paulo neste arquivo)
      [{ data_fim: '2027-01-01' }, { lte: '2027-01-01T02:59:59.999Z' }],
      [{}, undefined], // todo o período
    ]
    for (const [query, esperado] of casos) {
      const r = await exportar(query)
      assert.equal(r.chamadas.length, 3)
      for (const c of r.chamadas.slice(1)) {
        const filtro = c.args.where.criado_em
        assert.deepEqual(filtro && JSON.parse(JSON.stringify(filtro)), esperado, `${c.op} ${JSON.stringify(query)}`)
      }
    }
  })

  test('isolamento: a campanha é buscada pelo tenant da sessão antes de ler respostas', async () => {
    const r = await exportar({ tenant_id: 'tenantB' }, { campanha: null })
    assert.equal(r.code, 404)
    assert.deepEqual(r.body, { erro: 'Campanha não encontrada.' })
    assert.deepEqual(r.chamadas, [{ op: 'campanha.findFirst', args: { where: { id: 'c1', tenant_id: 'tenantA' }, select: { id: true, titulo: true } } }])
  })

  test('grande volume: exporta tudo, sem take/skip', async () => {
    const muitos = Array.from({ length: 20_000 }, (_, i) => fb(`v${i}`))
    const r = await exportar({}, { feedbacks: muitos, confirmacoes: [] })
    assert.equal(r.body.split('\r\n').length, 20_001)
    for (const c of r.chamadas.slice(1)) assert.ok(!('take' in c.args) && !('skip' in c.args))
  })

  test('RBAC: a rota exige VISUALIZAR no módulo CAMPANHAS antes do handler', () => {
    const camada = (router as any).stack.find((l: any) => l.route?.path === '/:id/respostas.csv')
    assert.ok(camada.route.methods.get)
    const [guard, handler] = camada.route.stack.map((s: any) => s.handle)
    assert.equal(camada.route.stack.length, 2)
    assert.equal(handler, exportarRespostasCSV)
    let code = 0
    let passou = false
    guard({ adminUser: { role: 'VIEWER', permissoes_personalizadas: true, permissoes: [] } }, { status: (c: number) => { code = c; return { json: () => undefined } } }, () => { passou = true })
    assert.deepEqual([code, passou], [403, false])
  })
})

const GOLDEN: Record<string, string> = {"sem filtros":"3ff97f4662a45084b28893d41ca8b4cf4ab64e41724cb8cd268b099b9fe8afb1","inclui super usuario true":"cd44956811232a3f45c24f86944335707ffd7966a1e7f415cf68964899a17c01","inclui super usuario 1":"cd44956811232a3f45c24f86944335707ffd7966a1e7f415cf68964899a17c01","inclui super usuario outro valor":"3ff97f4662a45084b28893d41ca8b4cf4ab64e41724cb8cd268b099b9fe8afb1","data_inicio":"270ea2690a044eed578797a91804d9029fac4ce117c2de50190831abc1dc732f","data_fim":"7d4c31cb41cf1908e9e6312fd9f7eeb6b928cec7eea4f798469be59d06ecde1b","periodo":"30a6ef3f6d2bc4922fc748a1bbf253aeb194c38127d02bf4687e75147b74a256","cliente_id":"4be9a998fc4f9780dc49dc4efcc1a23f216ff538d96e8235b10fdce82813cdef","cliente_nome":"761e3f3d1120134775b96264ed21b556b768dfe5944b51f68245d0b13942fec1","unidade_id":"9fc9791b191a102abdb170b7bd1412689275cb1d9858f7126dade287474d0c09","unidade_nome com fallback clinica":"1accd4cf9d934c16449d40002ac23ba6689c6f501608e5692f4da222ef05c40b","perfil":"4be9a998fc4f9780dc49dc4efcc1a23f216ff538d96e8235b10fdce82813cdef","usuario_tipo":"f27ed20b1944e4aef8d1267219fe10f67b80635e0fcba2843a092d1a57d7831c","usuario_tipo super sem incluir":"01a585772eb279d9b70bfcf664ba57d2aa698a9c4e12b122087091413debb83c","estado":"4be9a998fc4f9780dc49dc4efcc1a23f216ff538d96e8235b10fdce82813cdef","nota zero":"e98901e8fe762b3cbb84b880032504a10c5e7f8da9932918adcf68ad97b4eca2","nota não numérica":"c1bae50b85cc06183c141a5f4fd5df0f88deb831785585fc363c2807e8886664","nps promotor":"7adfb6c1d298dc80507a98b751484cbcfd25f1f78b5cb0adcc43fa2f32b8a9b6","nps neutro":"c546a6b61e7efba63e4a06965b4be94e4130b87cb26df88c92966f9aa5e48b83","nps detrator":"9d6414ed1ce4d407ca2f1bc7421ad30f6f56ff8e2587715cb67ea3f76b84e028","nps desconhecido":"a9853b9a666f60747d198ce48c2f48333c79e46c695f0dd86b9b0db412b3266d","tem_telefone sim":"7adfb6c1d298dc80507a98b751484cbcfd25f1f78b5cb0adcc43fa2f32b8a9b6","tem_telefone nao":"6c3bfff8f686ab547f80ff195496fd58436b33ce6e6a5e0d1b8b087dbc9cbff1","busca nome no contexto":"1accd4cf9d934c16449d40002ac23ba6689c6f501608e5692f4da222ef05c40b","busca comentario":"7a969d1ae58901ceb291b76a7260ea7c44bd7e3bb585f98d4ef6ed95c47c84e9","busca telefone":"6f5dda5ac2caed2afc37b4ae416fd426d46b18414bd2e3c55d03fe0691a7f7b1","busca sem resultado":"01a585772eb279d9b70bfcf664ba57d2aa698a9c4e12b122087091413debb83c","filtros combinados":"6f5dda5ac2caed2afc37b4ae416fd426d46b18414bd2e3c55d03fe0691a7f7b1","query não string é ignorada":"3ff97f4662a45084b28893d41ca8b4cf4ab64e41724cb8cd268b099b9fe8afb1","sem respostas":"01a585772eb279d9b70bfcf664ba57d2aa698a9c4e12b122087091413debb83c","titulo com quebra":"16576e7e6623d199894bd9806b8ada59eb7d593270444799a473512f0bd7fbfe","titulo nulo":"b89c25389663790fb8ecc358f9bc74d5e3354daa3ed6252de2c09f17db07b421","campanha inexistente ou de outro tenant":"523b212caa6ad56d7c23105a7c0886a6637ecaac25764d07ad48df98457db8b2","erro na campanha":"0d5d6d7bdb736de582f87049f3c8c78061ea551a3ec8b38bec12f12a936be775","erro no feedback":"04da54c99917cb65aa59cd7bbf8a14726bd2098bab324accc548b6773bbdd59e","erro na confirmacao":"04da54c99917cb65aa59cd7bbf8a14726bd2098bab324accc548b6773bbdd59e","data inválida chega ao Prisma":"34f6ec722fd04d7417e6aabd954426af8ac3d8a3ac7218ce299b1c31b794880b"}
