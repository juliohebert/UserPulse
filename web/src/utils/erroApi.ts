import { HttpError } from '../services/api'

// Marcas de HTML, JSON, stack (inclusive em uma linha) ou erro interno.
const TECNICO = /[<>{}[\]\r\n]|(Error|Exception)\b|\bat \S+ \(|:\d+:\d+|prisma/i

// Os status presentes em `padroes` são recusas: mostra o motivo só se veio do campo `erro` da API
// e é uma frase curta; senão, o texto fixo do status. `null` = não é recusa (resultado incerto).
export function motivoRecusa(erro: unknown, padroes: Record<number, string>): string | null {
  if (!(erro instanceof HttpError) || !padroes[erro.status]) return null
  const texto = erro.message.trim()
  return erro.daApi && texto && texto.length <= 300 && !TECNICO.test(texto) ? texto : padroes[erro.status]
}

// Mensagem de tela para falha de leitura (GET): nunca devolve `message` ou corpo cru.
// `recurso` vem com artigo ("as campanhas"). Cancelamento é filtrado pelo consumidor.
export function mensagemLeituraApi(erro: unknown, recurso: string): string {
  if (erro instanceof HttpError && erro.status === 429) {
    return `Muitas solicitações ao carregar ${recurso}. Aguarde um momento antes de tentar novamente.`
  }
  return motivoRecusa(erro, {
    400: `Não foi possível carregar ${recurso}: consulta recusada.`,
    403: `Você não tem permissão para carregar ${recurso}.`,
    404: `Não foi possível encontrar ${recurso}.`,
    409: `Não foi possível carregar ${recurso} por um conflito. Tente novamente.`,
  }) ?? `Não foi possível carregar ${recurso}. Verifique a conexão e tente novamente.`
}
