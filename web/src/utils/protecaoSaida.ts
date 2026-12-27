// Regras puras da proteção de saída dos editores (CONS-01A).

export interface GuardaSaida {
  sujo: boolean
  ocupado: boolean
}

export function decidirSaida(guarda: GuardaSaida | null | undefined): 'sair' | 'confirmar' | 'bloquear' {
  if (guarda?.ocupado) return 'bloquear'
  return guarda?.sujo ? 'confirmar' : 'sair'
}

export interface SessaoEditor {
  escopo: string
  // id do registro ou `novo:<location.key>`: cada entrada em "novo" é um formulário próprio.
  destino: string
  versao: number
}

// Versão nova = formulário remontado do zero. Só o pós-criação (novo → id salvo) continua na mesma instância,
// para não repetir as leituras de listas e referências.
export function proximaSessaoEditor(atual: SessaoEditor, escopo: string, destino: string, recemCriado: boolean): SessaoEditor {
  if (atual.escopo === escopo && atual.destino === destino) return atual
  const continua = recemCriado && atual.escopo === escopo && atual.destino.startsWith('novo:') && !destino.startsWith('novo:')
  return { escopo, destino, versao: continua ? atual.versao : atual.versao + 1 }
}

// Saída de segurança (logout, 401, troca de identidade) que recarrega o documento não pode ser retida pelo navegador.
let saidaLiberada = false

export function liberarSaida(): void {
  saidaLiberada = true
}

export function avisarAntesDeSair(event: BeforeUnloadEvent): void {
  if (saidaLiberada) return
  event.preventDefault()
  event.returnValue = ''
}
