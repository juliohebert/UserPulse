import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import jwt from 'jsonwebtoken'
import { signSessionToken, verifySessionToken } from './auth'
import {
  assinarGravadorSessao, assinarJornada, assinarTour, AUDIENCIA_TOUR, motivoRequerenteNegado, origemAutorizada,
  verificarGravadorSessao, verificarJornada, verificarTour, type Requerente,
} from './autorizacaoPrevia'

// SEC-PREVIEW-01A — regras puras (token, origem, requerente). Sem banco, sem rede, segredo sintético.
const SEGREDO = 'segredo-sintetico-autorizacao-previa-0123456789'
process.env.ADMIN_JWT_SECRET = SEGREDO

const VINCULO = { v: 1 as const, tenant_id: 'ta', public_key: 'pk', admin_user_id: 'adm', sistema_id: 's1', origin: 'https://app.cliente.test' }
const RASCUNHO = { titulo: '', descricao: '', prioridade: 0, tour_existente: false, passos: [] }
const agora = () => Math.floor(Date.now() / 1000)
const claimsTour = () => ({ ...VINCULO, modo: 'previa' as const, rascunho: RASCUNHO, aud: AUDIENCIA_TOUR, iat: agora(), exp: agora() + 600 })

describe('token', () => {
  test('roundtrip em HS256, sem sub e com validade de 10 min / 2 h', () => {
    const tour = assinarTour({ ...VINCULO, modo: 'previa', rascunho: RASCUNHO })
    const claims = verificarTour(tour.token)!
    assert.equal(claims.exp - claims.iat, 600)
    assert.equal('sub' in claims, false)
    assert.equal(jwt.decode(tour.token, { complete: true })!.header.alg, 'HS256')
    const sessao = verificarGravadorSessao(assinarGravadorSessao({ ...VINCULO, modo: 'gravador' }).token)!
    assert.equal(sessao.exp - sessao.iat, 7200)
  })

  test('cada audiência só serve ao próprio uso', () => {
    const tour = assinarTour({ ...VINCULO, modo: 'gravador', rascunho: RASCUNHO }).token
    const sessao = assinarGravadorSessao({ ...VINCULO, modo: 'gravador' }).token
    const jornada = assinarJornada({ ...VINCULO, modo: 'previa', jornada_id: 'j1' }).token
    // Formato do token de prévia removido no SEC-PREVIEW-01C.
    const antigo = jwt.sign({ tenant_id: 'ta', jornada_id: 'j1', admin_user_id: 'adm', nonce: 'n', aud: 'userpulse:jornada-preview' }, SEGREDO)
    for (const t of [sessao, jornada, antigo]) assert.equal(verificarTour(t), null)
    for (const t of [tour, jornada, antigo]) assert.equal(verificarGravadorSessao(t), null)
    for (const t of [tour, sessao, antigo]) assert.equal(verificarJornada(t), null)
  })

  test('não se confunde com a sessão do painel, nos dois sentidos', () => {
    assert.equal(verifySessionToken(assinarTour({ ...VINCULO, modo: 'previa', rascunho: RASCUNHO }).token), null)
    assert.equal(verificarTour(signSessionToken({ sub: 'adm', email: 'a@exemplo.invalid', role: 'ADMIN' })), null)
  })

  test('recusa adulterado, outro segredo/algoritmo, expirado, sem exp, validade longa e claim extra', () => {
    const ok = jwt.sign(claimsTour(), SEGREDO)
    assert.ok(verificarTour(ok))
    const [cabecalho, , assinatura] = ok.split('.')
    const trocado = Buffer.from(JSON.stringify({ ...claimsTour(), tenant_id: 'tb' })).toString('base64url')
    const { exp: _exp, ...semExp } = claimsTour()
    const invalidos = [
      `${cabecalho}.${trocado}.${assinatura}`,
      '', 'abc.def.ghi',
      jwt.sign(claimsTour(), 'outro-segredo-sintetico-0123456789abcdef'),
      jwt.sign(claimsTour(), SEGREDO, { algorithm: 'HS512' }),
      jwt.sign(claimsTour(), null, { algorithm: 'none' }),
      jwt.sign({ ...claimsTour(), iat: agora() - 700, exp: agora() - 100 }, SEGREDO),
      jwt.sign(semExp, SEGREDO),
      jwt.sign({ ...claimsTour(), exp: agora() + 3600 }, SEGREDO),
      jwt.sign({ ...claimsTour(), sub: 'adm' }, SEGREDO),
      jwt.sign({ ...claimsTour(), extra: true }, SEGREDO),
      'a'.repeat(70_000),
    ]
    invalidos.forEach((t, i) => assert.equal(verificarTour(t), null, `caso ${i}`))
  })
})

describe('origemAutorizada', () => {
  const sistema = { url_base: 'https://app.cliente.test/inicio', dominios: ['Extra.cliente.test', '*.curinga.test', ''] }

  test('aceita origem da url_base ou hostname exato do catálogo em HTTPS padrão', () => {
    assert.equal(origemAutorizada('https://app.cliente.test/x?y=1#z', sistema), 'https://app.cliente.test')
    assert.equal(origemAutorizada('https://extra.cliente.test:443/x', sistema), 'https://extra.cliente.test')
    assert.equal(origemAutorizada('https://app.cliente.test:8443/', { url_base: 'https://app.cliente.test:8443', dominios: [] }), 'https://app.cliente.test:8443')
  })

  test('recusa porta, subdomínio, sufixo, curinga, HTTP remoto, credenciais e outros esquemas', () => {
    for (const url of [
      'https://app.cliente.test:8443/', 'https://extra.cliente.test:8443/', 'https://sub.extra.cliente.test/', 'https://cliente.test/',
      'https://app.cliente.test.atacante.test/', 'https://a.curinga.test/', 'https://*.curinga.test/', 'http://app.cliente.test/',
      'http://extra.cliente.test/', 'https://user:senha@app.cliente.test/', 'https://@app.cliente.test/', 'https://app.cliente.test\\@atacante.test/',
      'https:app.cliente.test', '//app.cliente.test/', 'javascript:alert(1)', 'data:text/html,x', ' https://app.cliente.test/', '', 7, undefined,
    ]) assert.equal(origemAutorizada(url, sistema), null, String(url))
  })

  test('sistema sem endereço cadastrado não autoriza nada', () => {
    for (const s of [{ url_base: null, dominios: [] }, { url_base: '', dominios: [''] }, { url_base: 'app.cliente.test', dominios: [] }]) {
      assert.equal(origemAutorizada('https://app.cliente.test/', s), null)
    }
  })

  test('HTTP só em host local e exatamente a url_base', () => {
    const local = { url_base: 'http://localhost:5173', dominios: ['localhost'] }
    assert.equal(origemAutorizada('http://localhost:5173/tela', local), 'http://localhost:5173')
    assert.equal(origemAutorizada('http://localhost:3000/', local), null)
    assert.equal(origemAutorizada('http://127.0.0.1:5173/', local), null)
    assert.equal(origemAutorizada('http://localhost/', { url_base: null, dominios: ['localhost'] }), null)
    assert.equal(origemAutorizada('http://interno.test/', { url_base: 'http://interno.test', dominios: [] }), null)
  })
})

describe('motivoRequerenteNegado', () => {
  const tenant = (extra: Record<string, unknown> = {}) => ({ status: 'ACTIVE', trial_fim: null, licenca_fim: null, onboarding_interno: false, plano: null, ...extra })
  const u = (extra: Record<string, unknown> = {}, t: Record<string, unknown> = {}) =>
    ({ role: 'ADMIN', permissoes_personalizadas: false, permissoes: [], tenant: tenant(t), ...extra }) as unknown as Requerente
  const personalizado = (modulo: string, nivel: string) => u({ role: 'VIEWER', permissoes_personalizadas: true, permissoes: [{ modulo, nivel }] })
  const vencido = { status: 'TRIAL', trial_fim: new Date(Date.now() - 86_400_000) }

  test('Tour exige escrita efetiva; Jornada só visualização', () => {
    assert.equal(motivoRequerenteNegado(u({ role: 'EDITOR' }), 'tour'), null)
    assert.match(motivoRequerenteNegado(u({ role: 'VIEWER' }), 'tour')!, /permissão/)
    assert.equal(motivoRequerenteNegado(u({ role: 'VIEWER' }), 'jornada'), null)
    assert.equal(motivoRequerenteNegado(personalizado('TOURS', 'GERENCIAR'), 'tour'), null)
    assert.match(motivoRequerenteNegado(personalizado('TOURS', 'VISUALIZAR'), 'tour')!, /permissão/)
    assert.match(motivoRequerenteNegado(personalizado('TOURS', 'GERENCIAR'), 'jornada')!, /permissão/)
  })

  test('senha temporária nega os dois usos, inclusive SUPER_ADMIN', () => {
    for (const role of ['ADMIN', 'SUPER_ADMIN']) {
      for (const uso of ['tour', 'jornada'] as const) {
        assert.match(motivoRequerenteNegado(u({ role, senha_temporaria: true }), uso)!, /temporária/)
      }
    }
  })

  test('plano sem Tours barra só o Tour', () => {
    const semTours = u({}, { plano: { permite_tours: false, permite_jornadas: true } })
    assert.match(motivoRequerenteNegado(semTours, 'tour')!, /plano/)
    assert.equal(motivoRequerenteNegado(semTours, 'jornada'), null)
  })

  test('bloqueios comerciais e exceção de SUPER_ADMIN iguais aos guards atuais', () => {
    assert.ok(motivoRequerenteNegado(u({}, vencido), 'tour'))
    assert.ok(motivoRequerenteNegado(u({}, vencido), 'jornada'))
    assert.equal(motivoRequerenteNegado(u({ role: 'SUPER_ADMIN' }, vencido), 'jornada'), null)
    assert.ok(motivoRequerenteNegado(u({ role: 'SUPER_ADMIN' }, vencido), 'tour'))
    for (const t of [{ status: 'SUSPENDED' }, { status: 'CANCELED' }, { onboarding_interno: true }]) {
      assert.ok(motivoRequerenteNegado(u({ role: 'SUPER_ADMIN' }, t), 'jornada'), JSON.stringify(t))
    }
  })
})
