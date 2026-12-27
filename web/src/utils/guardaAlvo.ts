// Identidade do alvo de um modal que lê e depois grava: cada abertura ou
// fechamento vale uma geração, e só a geração vigente pode alterar a tela.
export function criarGuardaAlvo() {
  let geracao = 0
  let alvo: string | null = null
  let pronto = false
  let enviando = false
  let controller: AbortController | null = null

  // Fecha ou invalida (inclusive no unmount): cancela a leitura pendente.
  function fechar() {
    geracao++
    alvo = null
    pronto = false
    controller?.abort()
    controller = null
  }

  return {
    fechar,
    abrir(chave: string) {
      fechar()
      alvo = chave
      controller = new AbortController()
      const minha = geracao
      const vigente = () => minha === geracao
      return {
        signal: controller.signal,
        vigente,
        // Chamar quando o formulário deste alvo foi carregado.
        pronta: () => { if (vigente()) pronto = true },
      }
    },
    enviando: () => enviando,
    // Trava síncrona: `null` se o alvo não é o corrente, ainda não carregou ou já há envio.
    iniciarEnvio(chave: string) {
      if (enviando || !pronto || alvo !== chave) return null
      enviando = true
      const minha = geracao
      return {
        vigente: () => minha === geracao,
        concluir: () => { enviando = false },
      }
    },
  }
}
