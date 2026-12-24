import { createHash } from 'node:crypto'
import { isIP } from 'node:net'

// Validador local (o módulo MCP está inativo e isolado por teste: nada fora de src/mcp pode importá-lo).
function exigirInteiroPositivo(valor: unknown, nome: string): number {
  if (typeof valor !== 'number' || !Number.isSafeInteger(valor) || valor <= 0) throw new Error(`${nome} deve ser um inteiro positivo e finito.`)
  return valor
}

// A6 fase 1 — freio de tentativas nas rotas PÚBLICAS de autenticação que custam bcrypt, e-mail ou criação de conta
// (login, cadastro, esqueci-senha, redefinir-senha). Contadores locais em memória, por processo: com N réplicas o teto
// efetivo é até N× o configurado e reiniciar zera. É freio de abuso, não cota exata (sem Redis, sem DB, sem migration).
//
// Por que não reaproveitar mcp/rateLimiter.ts: ele só tem `consumir` (sem consultar/estornar/zerar, que o login precisa
// para não punir quem acerta) e FALHA FECHADO ao saturar (bloquearia usuários legítimos sob ataque). Aqui a saturação
// falha ABERTA: descarta a chave mais antiga em vez de bloquear quem chega. O limiter do MCP não foi tocado.

export interface LimiteTentativas {
  /** Quantidade de chaves em memória (observabilidade/teste). */
  tamanho(): number
  /** Segundos até liberar, ou null se ainda há folga. Só consulta; não conta. */
  excedido(chave: string): number | null
  registrar(chave: string): void
  /** Estorna uma tentativa (ex.: pedido que não chegou a custar bcrypt/e-mail). */
  liberar(chave: string): void
  zerar(chave: string): void
}

export function criarLimiteTentativas(opcoes: { limite: number; janelaMs: number; maxChaves?: number; agora?: () => number }): LimiteTentativas {
  exigirInteiroPositivo(opcoes?.limite, 'limite de tentativas')
  exigirInteiroPositivo(opcoes?.janelaMs, 'janela de tentativas (ms)')
  const maxChaves = opcoes.maxChaves === undefined ? 50_000 : exigirInteiroPositivo(opcoes.maxChaves, 'máximo de chaves')
  const agora = opcoes.agora ?? Date.now
  // Map preserva a ordem de inserção e toda janela tem a MESMA duração, então a ordem de inserção é a ordem de
  // expiração: as chaves vencidas ficam sempre na cabeça. Toda chave nova entra no fim (recriação = delete + set).
  const janelas = new Map<string, { inicio: number; n: number }>()
  const vivo = (j: { inicio: number }, t: number) => t - j.inicio < opcoes.janelaMs
  const LIMPEZA_POR_REGISTRO = 4 // limpeza amortizada e LIMITADA: nunca varre o mapa inteiro
  const aparar = (t: number) => {
    let i = 0
    for (const [k, v] of janelas) {
      if (i++ >= LIMPEZA_POR_REGISTRO || vivo(v, t)) break // cabeça viva ⇒ nenhuma outra expirou
      janelas.delete(k)
    }
  }
  return {
    tamanho: () => janelas.size,
    excedido(chave) {
      const t = agora()
      const j = janelas.get(chave)
      if (!j) return null
      if (!vivo(j, t)) { janelas.delete(chave); return null } // expirou: libera a memória
      return j.n >= opcoes.limite ? Math.max(1, Math.ceil((j.inicio + opcoes.janelaMs - t) / 1000)) : null
    },
    registrar(chave) {
      const t = agora()
      let j = janelas.get(chave)
      if (!j || !vivo(j, t)) {
        if (j) janelas.delete(chave) // recriar move a chave para o fim (mantém a ordem de expiração)
        aparar(t)
        // Cheio: falha ABERTA e O(1) — descarta a mais antiga em vez de bloquear quem chega nem varrer o mapa.
        if (janelas.size >= maxChaves) janelas.delete(janelas.keys().next().value as string)
        j = { inicio: t, n: 0 }
        janelas.set(chave, j)
      }
      j.n += 1
    },
    liberar(chave) {
      const j = janelas.get(chave)
      if (j && vivo(j, agora()) && j.n > 0) j.n -= 1
    },
    zerar(chave) { janelas.delete(chave) },
  }
}

/** E-mail normalizado como o login já faz (trim + minúsculas). Inválido/ausente/absurdo → null (sem chave por e-mail). */
export function normalizarEmailParaLimite(valor: unknown): string | null {
  if (typeof valor !== 'string') return null
  const e = valor.trim().toLowerCase()
  return e && e.length <= 254 ? e : null
}

/** Chave opaca: nunca guarda o e-mail/token em claro na memória do limiter. */
export function chaveLimite(escopo: string, ...partes: string[]): string {
  return `${escopo}:${createHash('sha256').update(partes.join('\u0000')).digest('hex').slice(0, 32)}`
}

// ── IP do cliente: só quando a infra confirmar como ele chega ──────────────────────────────────────────────────
// 'desligado' (padrão): NÃO há chave por IP. Atrás de proxy o socket é o do proxy, e X-Forwarded-For vindo do usuário
// é forjável; limitar por IP nessas condições bloquearia a clínica inteira (NAT) ou seria burlável.
// 'socket': o servidor recebe conexões diretas dos clientes (sem proxy) → usa o IP do socket.
// 'xff:N': há exatamente N proxies confiáveis à frente; cada um acrescenta o IP que viu ao X-Forwarded-For, então o
//          cliente real é a N-ésima entrada a partir do FIM (o que o usuário injeta fica à esquerda e é ignorado).
export type ModoIp = { tipo: 'desligado' } | { tipo: 'socket' } | { tipo: 'xff'; saltos: number }

export function lerModoIp(bruto: string | undefined): ModoIp {
  const v = (bruto ?? '').trim().toLowerCase()
  if (v === 'socket') return { tipo: 'socket' }
  const m = /^xff:(\d{1,2})$/.exec(v)
  if (m && Number(m[1]) >= 1) return { tipo: 'xff', saltos: Number(m[1]) }
  return { tipo: 'desligado' } // ausente ou inválido: o mais seguro para não bloquear legítimos
}

export function ipDoCliente(
  req: { socket?: { remoteAddress?: string }; headers: Record<string, string | string[] | undefined> },
  modo: ModoIp,
): string | null {
  let ip: string | undefined
  if (modo.tipo === 'socket') ip = req.socket?.remoteAddress
  else if (modo.tipo === 'xff') {
    const h = req.headers['x-forwarded-for']
    const partes = (Array.isArray(h) ? h.join(',') : h ?? '').split(',').map(s => s.trim()).filter(Boolean)
    if (partes.length < modo.saltos) return null // cadeia menor que a esperada: não confia
    ip = partes[partes.length - modo.saltos]
  }
  if (!ip) return null
  ip = ip.replace(/^::ffff:/i, '')
  return isIP(ip) !== 0 ? ip : null // IPv4/IPv6 válido de verdade (node:net), nunca texto arbitrário como chave
}

// ── Configuração (ambiente) ────────────────────────────────────────────────────────────────────────────────────
export interface ConfigLimitesAuth {
  desligado: boolean
  modoIp: ModoIp
  loginJanelaMs: number; loginContaIp: number; loginIp: number
  cadastroJanelaMs: number; cadastroEmail: number; cadastroIp: number
  esqueciJanelaMs: number; esqueciEmail: number; esqueciIp: number
  redefinirJanelaMs: number; redefinirToken: number; redefinirIp: number
}

function inteiro(env: NodeJS.ProcessEnv, nome: string, padrao: number): number {
  const n = Number(env[nome])
  return Number.isSafeInteger(n) && n > 0 ? n : padrao // inválido não derruba o boot nem vira "sem limite"
}

// Padrões CONSERVADORES e NÃO medidos (sem tráfego real como evidência; ver relatório da A6): escolhidos pelo uso humano
// esperado — uma pessoa digitando a senha erra poucas vezes; cadastro e recuperação são raros por e-mail. Ajustáveis por env.
export function lerConfigLimitesAuth(env: NodeJS.ProcessEnv = process.env): ConfigLimitesAuth {
  const modoIp = lerModoIp(env.AUTH_RL_IP_MODO)
  const min = (n: string, p: number) => inteiro(env, n, p) * 60_000
  return {
    desligado: (env.AUTH_RL_DESLIGADO ?? '').trim().toLowerCase() === 'true',
    modoIp,
    loginJanelaMs: min('AUTH_RL_LOGIN_JANELA_MIN', 15),
    loginContaIp: inteiro(env, 'AUTH_RL_LOGIN_CONTA_IP', 10), // mesma conta, mesmo IP confiável
    // NÃO existe teto por e-mail isolado no login: quem conhece o e-mail de alguém travaria o login legítimo dele.
    // Sem IP confiável, o login não tem limite por conta (depende de a infra confirmar o IP real).
    loginIp: inteiro(env, 'AUTH_RL_LOGIN_IP', 200), // só FALHAS por IP (sucesso estorna): margem alta para NAT de clínica
    cadastroJanelaMs: min('AUTH_RL_CADASTRO_JANELA_MIN', 60),
    cadastroEmail: inteiro(env, 'AUTH_RL_CADASTRO_EMAIL', 3),
    cadastroIp: inteiro(env, 'AUTH_RL_CADASTRO_IP', 20),
    esqueciJanelaMs: min('AUTH_RL_ESQUECI_JANELA_MIN', 60),
    esqueciEmail: inteiro(env, 'AUTH_RL_ESQUECI_EMAIL', 3),
    esqueciIp: inteiro(env, 'AUTH_RL_ESQUECI_IP', 30),
    redefinirJanelaMs: min('AUTH_RL_REDEFINIR_JANELA_MIN', 60),
    redefinirToken: inteiro(env, 'AUTH_RL_REDEFINIR_TOKEN', 10),
    redefinirIp: inteiro(env, 'AUTH_RL_REDEFINIR_IP', 30),
  }
}
