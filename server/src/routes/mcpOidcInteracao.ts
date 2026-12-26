import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import cookieParser from 'cookie-parser'
import express, { Router, type NextFunction, type Request, type Response } from 'express'
import { ADMIN_SESSION_COOKIE } from '../lib/auth'
import { requireAcessoOperacional } from '../middleware/requireAcessoOperacional'
import { requireAdminAuth } from '../middleware/requireAdminAuth'
import { requireAcessoModulo } from '../middleware/requireAcessoModulo'
import { ArtefatoOidcIndisponivelError } from '../services/mcpOidcPrismaAdapter'
import { ESCOPOS_MCP_LEITURA } from '../services/mcpOidcProviderLocal'
import { caminhoLoginComRetorno, enviarPagina, paginaConsentimento, paginaErroInteracao } from './mcpOidcInteracaoHtml'

/**
 * MCP-P07c — rotas de INTERAÇÃO do provider OIDC (login = sessão UserPulse existente + consentimento explícito).
 * Montado só pela composição remota (flag) e por harness/teste. GET devolve JSON ou, com `telaHtml` e navegação de
 * browser, a tela de consentimento; POST confirma ou nega. Admin, tenant e sub vêm SEMPRE de
 * `req.adminUser` (requireAdminAuth real: cookie assinado + banco), nunca do corpo.
 */

export interface DepsInteracaoOidc {
  provider: any
  /** Origem exata aceita no POST (ex.: http://127.0.0.1:PORTA; no modo remoto, a origem HTTPS pública). */
  origemEsperada: string
  /** Opt-in do modo remoto: aceita origem https. Sem ele, só loopback. */
  permitirOrigemHttps?: boolean
  /** Restrição adicional de elegibilidade (ex.: tenant do piloto). */
  elegivel?: (admin: NonNullable<Request['adminUser']>) => boolean
  /** Chave de CSRF de 32 bytes, independente da sessão e das chaves do provider. */
  csrfKey: Uint8Array
  /**
   * Opt-in do modo remoto: navegação de browser (Accept text/html) recebe telas e formulário. Sem ele, ou sem esse
   * Accept, vale o contrato JSON.
   */
  telaHtml?: { nomeCliente: string; origemRetorno: string }
  /** Opcional (harness/teste): só etapa + nome/mensagem do erro capturado; nunca cookie, token ou corpo. */
  diagnostico?: (d: { etapa: string; error: string; error_description?: string }) => void
}

const ESCOPOS_OK = new Set<string>(ESCOPOS_MCP_LEITURA)
/** Só os escopos de leitura MCP (sem openid/offline_access/escrita). Vazio/ausente também é recusado. */
const escoposPermitidos = (scope: unknown) => {
  const lista = typeof scope === 'string' ? scope.split(' ').filter(Boolean) : []
  return lista.length > 0 && lista.every((s) => ESCOPOS_OK.has(s))
}
const sha256 =(s: string) => createHash('sha256').update(s).digest('hex')

/** Piloto: só ADMIN ativo, sem senha temporária (senha definida pelo próprio usuário), tenant operacional. */
function exigirAdminElegivel(req: Request, res: Response, next: NextFunction): void {
  const a = req.adminUser
  if (!a || a.role !== 'ADMIN' || !a.ativo || a.senha_temporaria) {
    res.status(403).json({ erro: 'Usuário não elegível para autorizar o MCP.' })
    return
  }
  next()
}

export function criarRouterInteracaoOidc(deps: DepsInteracaoOidc): Router {
  if (!(deps.csrfKey instanceof Uint8Array) || deps.csrfKey.length !== 32) throw new Error('csrfKey deve ter 32 bytes')
  const origemLoopback = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/
  const origemHttps = /^https:\/\/[a-z0-9.-]+(:\d+)?$/
  if (!deps.provider || typeof deps.origemEsperada !== 'string'
    || !(origemLoopback.test(deps.origemEsperada) || (deps.permitirOrigemHttps === true && origemHttps.test(deps.origemEsperada)))) {
    throw new Error('origemEsperada deve ser uma origem http de loopback')
  }
  const { provider, origemEsperada } = deps
  const router = Router()

  // CSRF preso a uid + admin + sessão UserPulse (hash do cookie assinado): outro usuário ou outra sessão não reutiliza.
  const csrfDe = (uid: string, adminId: string, sessaoCookie: string) =>
    createHmac('sha256', deps.csrfKey).update(['csrf-oidc', uid, adminId, sha256(sessaoCookie)].join('\0')).digest('hex')
  // Só hex de 64 caracteres é comparado (Unicode/tamanho distinto nunca chega ao timingSafeEqual).
  const HEX64 = /^[a-f0-9]{64}$/
  const hexConfere = (a: unknown, b: unknown) =>
    typeof a === 'string' && typeof b === 'string' && HEX64.test(a) && HEX64.test(b) && timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'))
  const csrfConfere = hexConfere
  // Vínculo EXATO com a sessão UserPulse do login: HMAC(admin + hash do cookie assinado). Vai no resultado do login
  // (persistido pelo provider na interação → lastSubmission da interação de consentimento); sem tabela nova.
  const vinculoSessao = (adminId: string, sessaoCookie: string) =>
    createHmac('sha256', deps.csrfKey).update(['sessao-oidc', adminId, sha256(sessaoCookie)].join('\0')).digest('hex')
  const sessaoConfere = (detalhes: any, adminId: string, sessaoCookie: string) =>
    hexConfere(detalhes?.lastSubmission?.userpulse_sessao, vinculoSessao(adminId, sessaoCookie))
  const diag = (etapa: string, e: unknown) => {
    try { deps.diagnostico?.({ etapa, error: String((e as any)?.name ?? 'Error'), error_description: (e as any)?.message ? String((e as any).message) : undefined }) } catch { /* nunca afeta o fluxo */ }
  }

  const exigirElegibilidadeExtra = (req: Request, res: Response, next: NextFunction) => {
    if (deps.elegivel && !deps.elegivel(req.adminUser!)) { res.status(403).json({ erro: 'Usuário não elegível para autorizar o MCP.' }); return }
    next()
  }

  const querHtml = (req: Request) => Boolean(deps.telaHtml) && /\btext\/html\b/.test(req.headers.accept ?? '')
  const formulario = express.urlencoded({ extended: false, limit: '2kb', parameterLimit: 4 })
  const lerFormulario = (req: Request, res: Response, next: NextFunction) => (deps.telaHtml ? formulario(req, res, next) : next())

  // Navegação de browser: toda resposta de erro (inclusive dos middlewares de auth/acesso) vira tela; sem sessão,
  // leva ao login existente com retorno montado AQUI a partir do uid (nunca de entrada do cliente).
  router.use('/interaction', (req: Request, res: Response, next: NextFunction) => {
    if (!querHtml(req)) return next()
    const uid = /^\/([^/]+)(\/confirm)?$/.exec(req.path)?.[1] ?? ''
    const json = res.json.bind(res)
    res.json = ((corpo?: { erro?: unknown }) => {
      if (res.statusCode < 400) return json(corpo)
      const login = res.statusCode === 401 ? caminhoLoginComRetorno(uid) : null
      if (login) { res.redirect(303, login); return res }
      return enviarPagina(res, res.statusCode, paginaErroInteracao(res.statusCode, corpo?.erro), deps.telaHtml!.origemRetorno)
    }) as Response['json']
    next()
  })

  router.use('/interaction', cookieParser(), requireAdminAuth,requireAcessoOperacional, exigirAdminElegivel, exigirElegibilidadeExtra, requireAcessoModulo('CAMPANHAS', 'VISUALIZAR'))

  router.get('/interaction/:uid', async (req: Request, res: Response) => {
    try {
      const admin = req.adminUser!
      const detalhes = await provider.interactionDetails(req, res)
      if (detalhes.uid !== req.params.uid) { res.status(400).json({ erro: 'interacao_invalida' }); return }
      if (!escoposPermitidos(detalhes.params?.scope)) { // qualquer escopo fora da allowlist de leitura (ex.: escrita) é negado
        await provider.interactionFinished(req, res, { error: 'invalid_scope', error_description: 'escopo não permitido' }, { mergeWithLastSubmission: false })
        return
      }
      if (detalhes.prompt.name === 'login') {
        // Sessão OIDC anterior de OUTRO admin: nega aqui (sem isto o provider abriria a página de logout/troca de conta).
        // Nada de código/grant; o novo admin precisa de uma nova sessão OIDC (outro navegador/jar). Sessão antiga nunca é reutilizada.
        if (detalhes.session?.accountId && detalhes.session.accountId !== admin.id) {
          await provider.interactionFinished(req, res, { error: 'access_denied', error_description: 'sessão OIDC de outro usuário' }, { mergeWithLastSubmission: false })
          return
        }
        // O login É a sessão UserPulse validada acima; o provider recebe só o id do AdminUser autenticado.
        const cookieLogin = String(req.cookies?.[ADMIN_SESSION_COOKIE] ?? '')
        await provider.interactionFinished(req, res, { login: { accountId: admin.id, remember: false }, userpulse_sessao: vinculoSessao(admin.id, cookieLogin) }, { mergeWithLastSubmission: false })
        return
      }
      if (detalhes.prompt.name !== 'consent') { res.status(400).json({ erro: 'interacao_invalida' }); return }
      const sessaoCookie = String(req.cookies?.[ADMIN_SESSION_COOKIE] ?? '')
      if (detalhes.session?.accountId !== admin.id || !sessaoConfere(detalhes, admin.id, sessaoCookie)) { res.status(403).json({ erro: 'sessao_divergente' }); return }
      res.setHeader('cache-control', 'no-store')
      const escopos = String(detalhes.params.scope ?? '').split(' ').filter(Boolean)
      const csrf = csrfDe(detalhes.uid, admin.id, sessaoCookie)
      if (querHtml(req)) {
        enviarPagina(res, 200, paginaConsentimento({
          uid: detalhes.uid, csrf, clientId: String(detalhes.params.client_id), nomeCliente: deps.telaHtml!.nomeCliente,
          escopos, nome: admin.nome, email: admin.email,
        }), deps.telaHtml!.origemRetorno)
        return
      }
      res.json({
        uid: detalhes.uid, client_id: detalhes.params.client_id,
        escopos_solicitados: escopos,
        recursos_pendentes: Object.keys(detalhes.prompt.details?.missingResourceScopes ?? {}),
        csrf,
      })
    } catch (e) { diag('interacao_get', e); res.status(400).json({ erro: 'interacao_invalida' }) }
  })

  router.post('/interaction/:uid/confirm', express.json({ limit: '2kb' }), lerFormulario, async (req: Request, res: Response) => {
    try {
      const admin = req.adminUser!
      if (req.get('origin') !== origemEsperada) { res.status(403).json({ erro: 'origem_invalida' }); return }
      const corpo = { ...(req.body ?? {}) } as { consentimento?: unknown; csrf?: unknown }
      // O formulário só envia texto: apenas 'sim'/'nao' viram decisão. No JSON o booleano continua obrigatório.
      if (deps.telaHtml && req.is('application/x-www-form-urlencoded')) {
        corpo.consentimento = corpo.consentimento === 'sim' ? true : corpo.consentimento === 'nao' ? false : undefined
      }
      if (typeof corpo.csrf !== 'string' || corpo.csrf.length === 0) { res.status(403).json({ erro: 'csrf_invalido' }); return }
      if (typeof corpo.consentimento !== 'boolean') { res.status(400).json({ erro: 'consentimento_requerido' }); return }
      const detalhes = await provider.interactionDetails(req, res)
      if (detalhes.uid !== req.params.uid || detalhes.prompt.name !== 'consent') { res.status(400).json({ erro: 'interacao_invalida' }); return }
      if (!escoposPermitidos(detalhes.params?.scope)) { res.status(400).json({ erro: 'escopo_nao_permitido' }); return }
      const sessaoCookie = String(req.cookies?.[ADMIN_SESSION_COOKIE] ?? '')
      if (detalhes.session?.accountId !== admin.id || !sessaoConfere(detalhes, admin.id, sessaoCookie)) { res.status(403).json({ erro: 'sessao_divergente' }); return }
      if (detalhes.result) { res.status(409).json({ erro: 'interacao_ja_concluida' }); return } // sem segunda decisão/grant na mesma interação
      if (!csrfConfere(corpo.csrf, csrfDe(detalhes.uid, admin.id, sessaoCookie))) { res.status(403).json({ erro: 'csrf_invalido' }); return }

      // Claim ATÔMICO da decisão (UPDATE condicional na própria linha da Interaction, P07b): em POSTs simultâneos só um
      // passa daqui; os demais recebem 409 sem criar grant. Vale para consentir e para negar (uma decisão por interação).
      try { await detalhes.adapter.consume(detalhes.uid) } catch (e) {
        if (e instanceof ArtefatoOidcIndisponivelError) { res.status(409).json({ erro: 'interacao_ja_concluida' }); return } // consumo repetido/perdido
        diag('interacao_consume', e)
        res.status(503).json({ erro: 'indisponivel' }) // falha de infraestrutura: fail-closed, nada de grant
        return
      }

      if (corpo.consentimento === false) { // negação explícita: nenhum grant é criado
        await provider.interactionFinished(req, res, { error: 'access_denied', error_description: 'consentimento negado' }, { mergeWithLastSubmission: false })
        return
      }
      const grant = new provider.Grant({ accountId: admin.id, clientId: detalhes.params.client_id })
      const faltantes = detalhes.prompt.details?.missingResourceScopes ?? {}
      for (const [indicador, escopos] of Object.entries(faltantes as Record<string, string[]>)) grant.addResourceScope(indicador, escopos.join(' '))
      const grantId = await grant.save()
      await provider.interactionFinished(req, res, { consent: { grantId } }, { mergeWithLastSubmission: true })
    } catch (e) { diag('interacao_confirm', e); if (!res.headersSent) res.status(400).json({ erro: 'interacao_invalida' }) }
  })

  return router
}
