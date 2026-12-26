import { HttpError } from '../services/api'

// Texto exibido no Login: sempre uma frase fixa. Nunca devolve corpo de
// resposta, mensagem do servidor nem texto de exceção.
const CREDENCIAIS = 'E-mail ou senha inválidos.'
const GENERICA = 'Não foi possível acessar sua conta. Tente novamente.'
const VERIFICACAO = 'Não foi possível verificar seu acesso. Recarregue a página e tente novamente.'
const LIMITE = 'Muitas tentativas. Aguarde alguns minutos e tente novamente.'
const INDISPONIVEL = 'O serviço está indisponível no momento. Tente novamente em instantes.'
const CONEXAO = 'Não foi possível conectar. Verifique sua conexão e tente novamente.'

export function mensagemErroLogin(erro: unknown): string {
  if (erro instanceof HttpError) {
    const { status, message } = erro
    // Só a mensagem conhecida do backend prova credencial errada (um proxy também responde 400/401).
    if (status === 400 || status === 401) return message === CREDENCIAIS ? CREDENCIAIS : GENERICA
    if (status === 403) return VERIFICACAO
    if (status === 429) return LIMITE
    if (status === 408 || (status >= 500 && status <= 599)) return INDISPONIVEL
    return GENERICA
  }
  // fetch rejeita com TypeError em falha de rede e com AbortError se cancelado.
  if (erro instanceof TypeError || (erro as { name?: unknown } | null)?.name === 'AbortError') return CONEXAO
  return GENERICA
}
