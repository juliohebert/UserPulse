import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto'
import prisma from '../lib/prisma'

/**
 * MCP-P07b — adapter de persistência do oidc-provider v9 (contrato: lib/adapters/memory_adapter.js).
 * SÓ persistência: sem mount, sem login/consentimento, sem endpoint. Não importa oidc-provider (ESM) nem src/mcp.
 *
 * Confidencialidade: ids/uid/userCode/grantId viram HMAC-SHA256 (chave de lookup); o payload vai cifrado com
 * AES-256-GCM (chave de cifra), AAD = modelo + id_hash. As duas chaves são derivadas por HKDF de UMA chave mestra de
 * 32 bytes INJETADA (sem fallback, nunca lida de env aqui, nunca logada).
 * Tempo: expiração e consumo usam o relógio do BANCO (UTC), único para todas as réplicas.
 */

/** Modelos persistidos no MVP. Client é estático (config), tokens JWT não são armazenados, refresh/device/DCR ficam fora. */
/** Consumo negado por regra (inexistente, expirado ou já consumido) — distinto de falha de infraestrutura (erro de banco etc.). */
export class ArtefatoOidcIndisponivelError extends Error {
  constructor(mensagem: string) { super(mensagem); this.name = 'ArtefatoOidcIndisponivelError' }
}

export const MODELOS_OIDC = ['Session', 'Interaction', 'Grant', 'AuthorizationCode', 'AccessToken'] as const
const PERMITIDOS = new Set<string>(MODELOS_OIDC)
/** Modelos indexados por grantId (revokeByGrantId os remove; Grant/Session/Interaction nunca). */
const GRANTAVEIS = new Set<string>(['AuthorizationCode', 'AccessToken'])
export const TTL_MAX_SEGUNDOS = 400 * 86_400
export const LIMITE_PADRAO_LIMPEZA = 200
export const LIMITE_MAX_LIMPEZA = 1000

type Payload = Record<string, unknown>
interface Chaves { enc: Buffer; lookup: Buffer; conta: Buffer }

/** Grant cifrado de uma conta, já decifrado. `criado`/`idHash` só servem de posição de paginação. */
export interface LinhaGrantConta { criado: string; idHash: string; payload: Record<string, unknown> }

export function derivarChavesOidc(chaveMestra: unknown): Chaves {
  if (!(chaveMestra instanceof Uint8Array) || chaveMestra.length !== 32) throw new Error('chave mestra OIDC deve ter exatamente 32 bytes (injetada)')
  const mestra = Buffer.from(chaveMestra)
  const d = (info: string) => Buffer.from(hkdfSync('sha256', mestra, 'userpulse-mcp-oidc-v1', info, 32))
  return { enc: d('enc'), lookup: d('lookup'), conta: d('account') }
}

const IV = 12
const TAG = 16

export class ArmazenamentoOidc {
  private readonly k: Chaves
  constructor(private readonly db: typeof prisma, chaveMestra: unknown) { this.k = derivarChavesOidc(chaveMestra) }

  private hmac(dominio: string, ...partes: string[]): string {
    return createHmac('sha256', this.k.lookup).update([dominio, ...partes].join('\0')).digest('hex')
  }
  private idHash(model: string, id: string) { return this.hmac('id', model, id) }
  private contaHash(accountId: string) { return createHmac('sha256', this.k.conta).update(accountId).digest('hex') }

  private cifrar(model: string, idHash: string, payload: Payload): Buffer {
    const iv = randomBytes(IV)
    const c = createCipheriv('aes-256-gcm', this.k.enc, iv)
    c.setAAD(Buffer.from(`${model}\0${idHash}`))
    const ct = Buffer.concat([c.update(JSON.stringify(payload), 'utf8'), c.final()])
    return Buffer.concat([iv, c.getAuthTag(), ct])
  }
  private decifrar(model: string, idHash: string, bruto: Uint8Array): Payload {
    try {
      const b = Buffer.from(bruto)
      const d = createDecipheriv('aes-256-gcm', this.k.enc, b.subarray(0, IV))
      d.setAAD(Buffer.from(`${model}\0${idHash}`))
      d.setAuthTag(b.subarray(IV, IV + TAG))
      return JSON.parse(Buffer.concat([d.update(b.subarray(IV + TAG)), d.final()]).toString('utf8')) as Payload
    } catch {
      throw new Error('integridade do artefato OIDC violada') // sem detalhe, sem payload
    }
  }

  private montar(model: string, linha: { id_hash: string; payload_cifrado: Uint8Array; consumido_s: number | null } | undefined): Payload | undefined {
    if (!linha) return undefined
    const p = this.decifrar(model, linha.id_hash, linha.payload_cifrado)
    if (linha.consumido_s !== null && linha.consumido_s !== undefined) p.consumed = Math.floor(Number(linha.consumido_s)) // consumo vem do banco, não do payload
    return p
  }

  async find(model: string, id: string): Promise<Payload | undefined> {
    if (!PERMITIDOS.has(model) || typeof id !== 'string' || !id) return undefined
    const [l] = await this.db.$queryRaw<Array<{ id_hash: string; payload_cifrado: Uint8Array; consumido_s: number | null }>>`
      SELECT "id_hash", "payload_cifrado", floor(extract(epoch from "consumido_em"))::float8 AS consumido_s
      FROM "mcp_oidc_artefatos"
      WHERE "model_nome" = ${model} AND "id_hash" = ${this.idHash(model, id)} AND "expira_em" > timezone('UTC', now())`
    return this.montar(model, l)
  }

  async findByUid(model: string, uid: string): Promise<Payload | undefined> {
    if (!PERMITIDOS.has(model) || typeof uid !== 'string' || !uid) return undefined
    const [l] = await this.db.$queryRaw<Array<{ id_hash: string; payload_cifrado: Uint8Array; consumido_s: number | null }>>`
      SELECT "id_hash", "payload_cifrado", floor(extract(epoch from "consumido_em"))::float8 AS consumido_s
      FROM "mcp_oidc_artefatos"
      WHERE "model_nome" = ${model} AND "uid_hash" = ${this.hmac('uid', model, uid)} AND "expira_em" > timezone('UTC', now())`
    return this.montar(model, l)
  }

  async findByUserCode(model: string, userCode: string): Promise<Payload | undefined> {
    if (!PERMITIDOS.has(model) || typeof userCode !== 'string' || !userCode) return undefined
    const [l] = await this.db.$queryRaw<Array<{ id_hash: string; payload_cifrado: Uint8Array; consumido_s: number | null }>>`
      SELECT "id_hash", "payload_cifrado", floor(extract(epoch from "consumido_em"))::float8 AS consumido_s
      FROM "mcp_oidc_artefatos"
      WHERE "model_nome" = ${model} AND "user_code_hash" = ${this.hmac('usercode', model, userCode)} AND "expira_em" > timezone('UTC', now())`
    return this.montar(model, l)
  }

  /** TTL obrigatório (segundos, finito, > 0, ≤ 400 dias). Linha já consumida NÃO é reativada: falha. */
  async upsert(model: string, id: string, payload: Payload, expiresIn: unknown): Promise<void> {
    if (!PERMITIDOS.has(model)) throw new Error(`modelo OIDC não persistido: ${String(model).slice(0, 40)}`)
    if (typeof id !== 'string' || !id || typeof payload !== 'object' || payload === null) throw new Error('artefato OIDC inválido')
    if (typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0 || expiresIn > TTL_MAX_SEGUNDOS) throw new Error('TTL obrigatório (0 < s ≤ 400 dias) para artefato OIDC')
    const idHash = this.idHash(model, id)
    const cifrado = this.cifrar(model, idHash, payload)
    const grantHash = GRANTAVEIS.has(model) && typeof payload.grantId === 'string' && payload.grantId ? this.hmac('grant', payload.grantId) : null
    const uidHash = model === 'Session' && typeof payload.uid === 'string' && payload.uid ? this.hmac('uid', model, payload.uid) : null
    const userCodeHash = typeof payload.userCode === 'string' && payload.userCode ? this.hmac('usercode', model, payload.userCode) : null
    // Só Grant novo: fora do DO UPDATE de propósito (sem backfill de linha antiga).
    const accountHash = model === 'Grant' && typeof payload.accountId === 'string' && payload.accountId ? this.contaHash(payload.accountId) : null
    const r = await this.db.$queryRaw<Array<{ ok: number }>>`
      INSERT INTO "mcp_oidc_artefatos"
        ("model_nome", "id_hash", "payload_cifrado", "grant_hash", "uid_hash", "user_code_hash", "account_hash", "expira_em", "criado_em")
      VALUES (${model}, ${idHash}, ${cifrado}::bytea, ${grantHash}, ${uidHash}, ${userCodeHash}, ${accountHash},
              timezone('UTC', now()) + (${expiresIn}::double precision) * interval '1 second', timezone('UTC', now()))
      ON CONFLICT ("model_nome", "id_hash") DO UPDATE SET
        "payload_cifrado" = EXCLUDED."payload_cifrado", "grant_hash" = EXCLUDED."grant_hash", "uid_hash" = EXCLUDED."uid_hash",
        "user_code_hash" = EXCLUDED."user_code_hash", "expira_em" = EXCLUDED."expira_em"
      WHERE "mcp_oidc_artefatos"."consumido_em" IS NULL OR "mcp_oidc_artefatos"."model_nome" = 'Interaction'
      RETURNING 1 AS ok`
    // Exceção deliberada (P07c): Interaction consumida = "decisão já tomada" (claim atômico do consentimento); o provider
    // ainda precisa gravar o resultado nela. O carimbo consumido_em NUNCA é alterado pelo upsert (não reativa); consume()
    // continua único (UPDATE condicional). AuthorizationCode/AccessToken/Grant/Session consumidos seguem bloqueados.
    if (r.length !== 1) throw new Error('artefato OIDC já consumido: reativação negada')
  }

  /** Grants NÃO expirados de uma conta, do mais novo ao mais antigo (keyset no índice por `account_hash`). */
  async listarGrantsDaConta(accountId: string, limite: number, depoisDe?: { criado: string; idHash: string }): Promise<LinhaGrantConta[]> {
    if (typeof accountId !== 'string' || !accountId) return []
    if (!Number.isSafeInteger(limite) || limite < 1 || limite > 100) throw new Error('limite de listagem inválido')
    const hash = this.contaHash(accountId)
    type Linha = { id_hash: string; payload_cifrado: Uint8Array; criado: string }
    const linhas = depoisDe
      ? await this.db.$queryRaw<Linha[]>`
          SELECT "id_hash", "payload_cifrado", "criado_em"::text AS criado FROM "mcp_oidc_artefatos"
          WHERE "account_hash" = ${hash} AND "model_nome" = 'Grant' AND "expira_em" > timezone('UTC', now())
            AND ("criado_em", "id_hash") < (${depoisDe.criado}::timestamp, ${depoisDe.idHash})
          ORDER BY "criado_em" DESC, "id_hash" DESC LIMIT ${limite}`
      : await this.db.$queryRaw<Linha[]>`
          SELECT "id_hash", "payload_cifrado", "criado_em"::text AS criado FROM "mcp_oidc_artefatos"
          WHERE "account_hash" = ${hash} AND "model_nome" = 'Grant' AND "expira_em" > timezone('UTC', now())
          ORDER BY "criado_em" DESC, "id_hash" DESC LIMIT ${limite}`
    return linhas.map((l) => ({ criado: l.criado, idHash: l.id_hash, payload: this.decifrar('Grant', l.id_hash, l.payload_cifrado) }))
  }

  /** Consumo atômico (UPDATE condicional): só o primeiro vence; inexistente, expirado ou repetido → erro (falha fechada). */
  async consume(model: string, id: string): Promise<void> {
    if (!PERMITIDOS.has(model) || typeof id !== 'string' || !id) throw new Error('artefato OIDC inexistente')
    const r = await this.db.$queryRaw<Array<{ ok: number }>>`
      UPDATE "mcp_oidc_artefatos" SET "consumido_em" = timezone('UTC', now())
      WHERE "model_nome" = ${model} AND "id_hash" = ${this.idHash(model, id)}
        AND "consumido_em" IS NULL AND "expira_em" > timezone('UTC', now())
      RETURNING 1 AS ok`
    if (r.length !== 1) throw new ArtefatoOidcIndisponivelError('artefato OIDC inexistente, expirado ou já consumido')
  }

  async destroy(model: string, id: string): Promise<void> {
    if (!PERMITIDOS.has(model) || typeof id !== 'string' || !id) return
    await this.db.mcpOidcArtefato.deleteMany({ where: { model_nome: model, id_hash: this.idHash(model, id) } })
  }

  /** Remove só AuthorizationCode/AccessToken do grant. Não toca Grant, Session nem Interaction. Idempotente. */
  async revokeByGrantId(grantId: string): Promise<void> {
    if (typeof grantId !== 'string' || !grantId) return
    await this.db.mcpOidcArtefato.deleteMany({ where: { grant_hash: this.hmac('grant', grantId), model_nome: { in: [...GRANTAVEIS] } } })
  }

  /**
   * Limpeza explícita e limitada (sem cron): só linhas já expiradas segundo o relógio do banco. Retorna quantas apagou.
   * Seguro contra renovação concorrente (ex.: Session renovada): a subconsulta trava com FOR UPDATE SKIP LOCKED (linha em
   * renovação é pulada) e o DELETE reafirma `expira_em <= agora`, reavaliado após esperar lock em READ COMMITTED.
   */
  async limparExpirados(limite: number = LIMITE_PADRAO_LIMPEZA): Promise<number> {
    if (!Number.isSafeInteger(limite) || limite < 1 || limite > LIMITE_MAX_LIMPEZA) throw new Error(`limite deve ser inteiro de 1 a ${LIMITE_MAX_LIMPEZA}`)
    return this.db.$executeRaw`
      DELETE FROM "mcp_oidc_artefatos" WHERE ("model_nome", "id_hash") IN (
        SELECT "model_nome", "id_hash" FROM "mcp_oidc_artefatos"
        WHERE "expira_em" <= timezone('UTC', now()) ORDER BY "expira_em" LIMIT ${limite} FOR UPDATE SKIP LOCKED)
        AND "expira_em" <= timezone('UTC', now())`
  }
}

/** Interface exigida pelo oidc-provider (`new Adapter(name)` ou factory). Retorna factory (função não construtível). */
export function criarAdapterOidcPrisma(armazenamento: ArmazenamentoOidc) {
  return (model: string) => ({
    upsert: (id: string, payload: Payload, expiresIn?: number) => armazenamento.upsert(model, id, payload, expiresIn),
    find: (id: string) => armazenamento.find(model, id),
    findByUid: (uid: string) => armazenamento.findByUid(model, uid),
    findByUserCode: (userCode: string) => armazenamento.findByUserCode(model, userCode),
    destroy: (id: string) => armazenamento.destroy(model, id),
    consume: (id: string) => armazenamento.consume(model, id),
    revokeByGrantId: (grantId: string) => armazenamento.revokeByGrantId(grantId),
  })
}
