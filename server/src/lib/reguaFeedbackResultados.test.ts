/**
 * REG-08 — quem vê a origem de uma resposta (autorização, identidade e e-mail), pela rota do painel com Prisma em memória.
 * Só dados fictícios; nenhuma conexão. Paginação/isolamento em SQL ficam na prova PG (.pgitest).
 */
import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'
import prisma from './prisma'
import { listarCampanhas, respostas } from '../controllers/reguaFeedback'
import { hashEmail } from './reguaIdentidade'

const ENDERECO = 'pessoa@exemplo.test'
const quando = new Date('2026-06-01T12:00:00Z')

const linha = () => ({
  id: 'e1', canal: 'EMAIL', usuario_id: 'u1', sistema: 'ERP', email_hash: hashEmail(ENDERECO),
  feedback: {
    usuario_id: 'u1', usuario_nome: 'Pessoa Fictícia', sistema: 'ERP', nota: 3, tipo_avaliacao: 'nps',
    campanha: { tenant_id: 'tA', sistema: 'ERP' },
    reguaComprovacao: {
      versao: 1, chave_id: 'k',
      contato: {
        tenant_id: 'tA', usuario_id: 'u1', versao: 1, chave_id: 'k', email: ENDERECO as string | null,
        consentimento_versao: '1', consentido_em: quando, revogado_em: null as Date | null,
        sistema: { identificador: 'ERP', ativo: true, credencialIntegracao: { chave_id: 'k' } },
      },
    },
  },
})

let origem = linha()
let suprimidos: string[] = []
let consultasDeOrigem = 0

const db = prisma as any
db.reguaFeedbackRegra.findFirst = async () => ({ id: 'r1' })
db.reguaFeedbackEntrega.findMany = async (args: any) => {
  if (!args.where.id) return [{ id: 'e1', canal: 'EMAIL', mensagem: 'm', resposta_texto: 'resposta real', respondido_em: quando }]
  consultasDeOrigem++
  assert.equal(args.where.tenant_id, 'tA')
  return [origem]
}
db.reguaSupressao.findMany = async () => suprimidos.map((email_hash) => ({ email_hash }))

async function pedir(sujeito: object) {
  let corpo: any
  const res = { status() { return this }, json(b: unknown) { corpo = b; return this } }
  await respostas({ adminUser: { tenant_id: 'tA', ...sujeito }, params: { id: 'r1' }, query: {} } as never, res as never)
  return corpo.itens[0]
}
const admin = { role: 'ADMIN', permissoes_personalizadas: false, permissoes: [] }

describe('REG-08: origem da resposta', () => {
  beforeEach(() => { origem = linha(); suprimidos = []; consultasDeOrigem = 0 })

  test('com leitura de Campanhas: nota, escala, respondente e e-mail de envio; sem hash', async () => {
    const item = await pedir(admin)
    assert.equal(item.resposta_texto, 'resposta real')
    assert.deepEqual(item.origem, { avaliacao: { nota: 3, min: 0, max: 10 }, nome: 'Pessoa Fictícia', identificador: 'u1', email_envio: ENDERECO })
    assert.doesNotMatch(JSON.stringify(item), /hash|token|chave/)
  })

  test('nome informado pelo host que é um endereço não vai como nome', async () => {
    origem.feedback.usuario_nome = 'nao-verificado@exemplo.test'
    assert.equal((await pedir(admin)).origem.nome, null)
  })

  test('título público e sistema da campanha só com leitura de Campanhas', async () => {
    db.campanha.findMany = async () => [{ id: 'c1', nome_interno: 'Interna', titulo: 'Pública', sistema: 'ERP' }]
    db.sistema.findMany = async () => []
    const listar = async (sujeito: object) => {
      let corpo: any
      await listarCampanhas({ adminUser: { tenant_id: 'tA', ...sujeito } } as never, { json(b: unknown) { corpo = b } } as never)
      return corpo[0]
    }
    assert.deepEqual(await listar(admin), { id: 'c1', nome_interno: 'Interna', titulo: 'Pública', sistema: 'ERP' })
    const soRegua = { role: 'ADMIN', permissoes_personalizadas: true, permissoes: [{ modulo: 'REGUA_FEEDBACK', nivel: 'VISUALIZAR' }] }
    assert.deepEqual(await listar(soRegua), { id: 'c1', nome_interno: 'Interna' })
  })

  test('só a Régua (permissão personalizada): resposta sem origem e sem consultar dados pessoais', async () => {
    const item = await pedir({ role: 'ADMIN', permissoes_personalizadas: true, permissoes: [{ modulo: 'REGUA_FEEDBACK', nivel: 'GERENCIAR' }] })
    assert.deepEqual(Object.keys(item).sort(), ['canal', 'id', 'mensagem', 'respondido_em', 'resposta_texto'])
    assert.equal(consultasDeOrigem, 0)
  })

  test('e-mail só com comprovação vigente e hash igual ao do envio', async () => {
    const casos: Array<() => void> = [
      () => { origem.feedback.reguaComprovacao = null as never },
      () => { origem.email_hash = hashEmail('outra@exemplo.test') },
      () => { origem.feedback.reguaComprovacao.contato.email = null },
      () => { origem.feedback.reguaComprovacao.contato.revogado_em = new Date(quando.getTime() + 1) },
      () => { origem.feedback.reguaComprovacao.contato.versao = 2 },
      () => { origem.feedback.reguaComprovacao.contato.tenant_id = 'tB' },
      () => { origem.feedback.reguaComprovacao.contato.usuario_id = 'u2' },
      () => { origem.feedback.reguaComprovacao.contato.sistema.identificador = 'CRM' },
      () => { origem.canal = 'IN_APP' },
      () => { suprimidos = [hashEmail(ENDERECO)] },
    ]
    for (const preparar of casos) {
      origem = linha(); suprimidos = []
      preparar()
      const item = await pedir(admin)
      assert.equal(item.origem.email_envio, null, String(preparar))
      assert.equal(item.origem.identificador, 'u1')
    }
  })

  test('feedback de outro tenant ou usuário que não bate com a entrega: sem origem', async () => {
    for (const preparar of [() => { origem.feedback.campanha.tenant_id = 'tB' }, () => { origem.feedback.usuario_id = 'u2' }]) {
      origem = linha()
      preparar()
      assert.equal((await pedir(admin)).origem, null)
    }
  })
})
