// UXR-03: estado das listagens só em memória (nada em URL ou storage; some no reload). Cada estado pertence a uma
// entrada do histórico (location.key, opaca) e tudo é descartado quando o escopo (identidade/autorização) muda.
// A origem do fluxo de cadastro não é inferida: quem sai da listagem passa a chave em `state.retornoLista`.
import type { AdminUser } from '../types'
import { acessoComercial } from './dashboard'
import { podeVisualizarModulo } from './permissions'

export const LIMITE_ESTADOS = 50

export function escopoListas(user: AdminUser | null): string | null {
  if (!user || !podeVisualizarModulo(user, 'CAMPANHAS') || acessoComercial(user).leituraBloqueada) return null
  return [user.id, user.tenant.id, user.role, user.permissoes_efetivas.CAMPANHAS].join(':')
}

export function criarMemoriaListas() {
  let escopo: string | null = null
  const estados = new Map<string, unknown>()

  return {
    escopo: () => escopo,

    definirEscopo(novo: string | null) {
      if (novo === escopo) return
      escopo = novo
      estados.clear()
    },

    // `doEscopo` é o escopo em que o estado foi montado: efeito atrasado não repovoa a memória de outra conta.
    salvar(doEscopo: string | null, chave: string, estado: unknown) {
      if (!escopo || doEscopo !== escopo) return
      // Reinsere no fim; passando do limite, sai o salvo há mais tempo (quem voltar a ele abre o padrão).
      estados.delete(chave)
      estados.set(chave, estado)
      if (estados.size > LIMITE_ESTADOS) estados.delete(estados.keys().next().value!)
    },

    // A própria entrada (voltar/avançar do navegador) vence; `retorno` é a referência recebida da listagem.
    restaurar<T>(chave: string, retorno?: string): T | undefined {
      return (estados.get(chave) ?? (retorno ? estados.get(retorno) : undefined)) as T | undefined
    },
  }
}

export const memoriaListas = criarMemoriaListas()
