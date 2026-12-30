// Cada ambiente do Asaas tem URL, chave e token de webhook próprios, sem fallback entre eles.
const AMBIENTES = {
  sandbox: { baseUrl: 'https://api-sandbox.asaas.com/v3', varChave: 'ASAAS_API_KEY', varToken: 'ASAAS_WEBHOOK_TOKEN' },
  production: {
    baseUrl: 'https://api.asaas.com/v3', varChave: 'ASAAS_PRODUCTION_API_KEY', varToken: 'ASAAS_PRODUCTION_WEBHOOK_TOKEN',
  },
} as const

const PREFIXO_CHAVE_PRODUCAO = '$aact_prod_'

export function ambienteAsaas(env: NodeJS.ProcessEnv = process.env): keyof typeof AMBIENTES {
  const ambiente = env.ASAAS_ENV?.trim().toLowerCase() || 'sandbox'
  if (ambiente !== 'sandbox' && ambiente !== 'production') {
    throw new Error(`ASAAS_ENV="${ambiente}" inválido. Use "sandbox" ou "production".`)
  }
  return ambiente
}

// As mensagens citam só o nome da variável, nunca o valor.
export function configAsaas(env: NodeJS.ProcessEnv = process.env): { apiKey: string; baseUrl: string } {
  const ambiente = ambienteAsaas(env)
  const { baseUrl, varChave } = AMBIENTES[ambiente]
  const apiKey = env[varChave]?.trim()
  if (!apiKey) throw new Error(`${varChave} não configurada (ver .env.example).`)
  if (apiKey.startsWith(PREFIXO_CHAVE_PRODUCAO) !== (ambiente === 'production')) {
    throw new Error(`${varChave} não é uma chave do ambiente ${ambiente}.`)
  }
  return { apiKey, baseUrl }
}

/** null = webhook recusado: ambiente inválido, token ausente ou token do sandbox copiado para produção. */
export function tokenWebhookAsaas(env: NodeJS.ProcessEnv = process.env): string | null {
  try {
    const ambiente = ambienteAsaas(env)
    const token = env[AMBIENTES[ambiente].varToken]?.trim()
    if (ambiente === 'production' && token === env[AMBIENTES.sandbox.varToken]?.trim()) return null
    return token || null
  } catch {
    return null
  }
}

/** Motivo (só nomes de variáveis) de ambiente inválido ou produção mal configurada; sandbox não é checado aqui. */
export function problemaConfigAsaas(env: NodeJS.ProcessEnv = process.env): string | null {
  try {
    if (ambienteAsaas(env) === 'sandbox') return null
    configAsaas(env)
  } catch (err) {
    return (err as Error).message
  }
  return tokenWebhookAsaas(env) ? null : 'ASAAS_PRODUCTION_WEBHOOK_TOKEN ausente ou igual ao do sandbox.'
}

/** Recusa de assinatura ou cobrança nova: produção exige liberação geral ou o tenant piloto. */
export function bloqueioContratacaoAsaas(tenantId: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const problema = problemaConfigAsaas(env)
  if (problema || ambienteAsaas(env) === 'sandbox') return problema
  if (env.ASAAS_PRODUCTION_CONTRATACAO_LIBERADA === 'true') return null
  const piloto = env.ASAAS_PRODUCTION_TENANT_PILOTO?.trim()
  return piloto && piloto === tenantId ? null : 'Contratação em produção não liberada para este tenant.'
}
