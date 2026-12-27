import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { get, put } from '../../services/api'
import type { Campanha } from '../../types'
import { useAuth } from '../../hooks/useAuth'
import { escopoListas } from '../../utils/memoriaListas'
import {
  AVISO_ACESSO_ALTERADO_CAMPANHA, CONFERENCIA_FALHOU, ERRO_INCERTO, ERRO_INCERTO_CAMPANHA,
  descricaoPublicacao, inicioAgendado, mensagemErroPublicacao, podeConfirmarPublicacao, resultadoConferencia,
} from './publicacao'
import { ehEdicaoConcorrente } from '../../utils/edicaoConcorrente'
import type { OrigemStatus } from './versaoCampanha'

// Publicação/reativação no editor e na Prévia. A listagem (Index.tsx) tem fluxo próprio.

export type DatasStatus = Pick<Campanha, 'status' | 'data_inicio' | 'data_fim'>
export type AvisoPublicacao = { tipo: 'sucesso' | 'erro' | 'aviso'; texto: string }

const datasStatus = ({ status, data_inicio, data_fim }: Campanha): DatasStatus => ({ status, data_inicio, data_fim })

export function usePublicacaoCampanha({ campanha, rotaId, podeEscrever, ocupadoFora = false, impedimento, aplicar, aoConflito }: {
  campanha: Campanha | null
  rotaId: string | undefined
  podeEscrever: boolean
  // Outra ação em andamento na tela (salvar, desativar etc.).
  ocupadoFora?: boolean
  // Motivo para não publicar agora; conferido ao abrir e ao confirmar.
  impedimento?: () => string | null
  // `dados` são só status e datas; `origem` diz de onde vieram (ver versaoCampanha.ts).
  aplicar: (id: string, dados: DatasStatus, origem: OrigemStatus) => void
  // 409 de versão: nada foi gravado. Devolve o aviso a exibir, ou null se a tela já mostra o seu.
  aoConflito: (id: string, mensagem: string) => string | null
}) {
  const { user } = useAuth()
  const { key: entrada } = useLocation()
  const conta = `${user?.id}:${user?.tenant.id}`
  const chave = `${conta}:${rotaId}`
  const contexto = `${escopoListas(user, 'CAMPANHAS')}:${podeEscrever}:${rotaId}:${entrada}`

  const [dialogo, setDialogo] = useState<{ alvo: Campanha; contexto: string } | null>(null)
  const [publicando, setPublicando] = useState(false)
  const [conferindo, setConferindo] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<AvisoPublicacao | null>(null)

  const atualRef = useRef({ contexto, chave, rotaId, aplicar, aoConflito })
  atualRef.current = { contexto, chave, rotaId, aplicar, aoConflito }
  const contaRef = useRef(conta)
  const dialogoAbertoRef = useRef(false)
  const abertoEmRef = useRef(0)
  const tentativaRef = useRef<object | null>(null)
  const conferenciaRef = useRef<object | null>(null)
  // Por conta e campanha: PUT sem resposta e resultado ainda não conferido.
  const pendentesRef = useRef(new Set<string>())
  const suspeitosRef = useRef(new Set<string>())
  const montadoRef = useRef(true)

  const fecharDialogo = () => {
    dialogoAbertoRef.current = false
    setDialogo(null)
    setErro(null)
  }

  // Só GET: nunca reenvia. Sem sucesso, a campanha segue bloqueada para nova tentativa.
  const conferir = async () => {
    const { contexto, chave, rotaId } = atualRef.current
    if (!rotaId || conferenciaRef.current || pendentesRef.current.has(chave)) return
    const conferencia = {}
    conferenciaRef.current = conferencia
    const vigente = () => conferenciaRef.current === conferencia && atualRef.current.contexto === contexto
    setConferindo(true)
    setAviso(null)
    try {
      const persistida = await get<Campanha>(`/campanhas/${rotaId}`)
      if (!vigente()) return
      suspeitosRef.current.delete(chave)
      atualRef.current.aplicar(rotaId, datasStatus(persistida), { tipo: 'conferencia', registro: persistida })
      fecharDialogo()
      setAviso(resultadoConferencia(persistida))
    } catch {
      if (!vigente()) return
      if (dialogoAbertoRef.current) setErro(CONFERENCIA_FALHOU)
      else setAviso({ tipo: 'erro', texto: CONFERENCIA_FALHOU })
    } finally {
      if (conferenciaRef.current === conferencia) {
        conferenciaRef.current = null
        setConferindo(false)
      }
    }
  }

  // Mudou identidade, tenant, permissão, campanha ou entrada: descarta o que estava em curso.
  useEffect(() => {
    const mesmaConta = contaRef.current === conta
    contaRef.current = conta
    const tinhaDialogo = dialogoAbertoRef.current
    tentativaRef.current = null
    conferenciaRef.current = null
    fecharDialogo()
    setPublicando(false)
    setConferindo(false)
    setAviso(tinhaDialogo && mesmaConta && !podeEscrever ? { tipo: 'aviso', texto: AVISO_ACESSO_ALTERADO_CAMPANHA } : null)
    if (suspeitosRef.current.has(chave)) conferir()
  }, [contexto])

  useEffect(() => {
    montadoRef.current = true
    return () => {
      montadoRef.current = false
      tentativaRef.current = null
      conferenciaRef.current = null
    }
  }, [])

  const solicitar = () => {
    if (!podeEscrever || ocupadoFora || !campanha || campanha.id !== rotaId) return
    if (dialogoAbertoRef.current || conferenciaRef.current) return
    if (pendentesRef.current.has(chave)) {
      setAviso({ tipo: 'aviso', texto: 'Há uma publicação anterior sem resposta. Aguarde e tente novamente.' })
      return
    }
    if (suspeitosRef.current.has(chave)) {
      conferir()
      return
    }
    const motivo = impedimento?.()
    if (motivo) {
      setAviso({ tipo: 'erro', texto: motivo })
      return
    }
    dialogoAbertoRef.current = true
    abertoEmRef.current = performance.now()
    setAviso(null)
    setErro(null)
    setDialogo({ alvo: campanha, contexto })
  }

  const confirmar = async () => {
    if (!dialogo || ocupadoFora || tentativaRef.current) return
    if (!podeConfirmarPublicacao({
      podeEscrever,
      contextoDialogo: dialogo.contexto,
      contextoAtual: atualRef.current.contexto,
      incerto: suspeitosRef.current.has(chave),
    })) return
    // Segundo clique/toque do gesto que abriu o diálogo não confirma.
    if (performance.now() - abertoEmRef.current < 400) return
    const motivo = impedimento?.()
    if (motivo) {
      setErro(motivo)
      return
    }
    const { alvo } = dialogo
    const tentativa = {}
    tentativaRef.current = tentativa
    pendentesRef.current.add(chave)
    suspeitosRef.current.add(chave)
    const vigente = () => tentativaRef.current === tentativa && atualRef.current.contexto === dialogo.contexto
    setPublicando(true)
    setErro(null)
    try {
      const enviado = alvo.atualizado_em
      const salva = await put<Campanha>(`/campanhas/${alvo.id}`, { status: 'ATIVA', atualizado_em: enviado })
      if (!vigente()) return
      const dados = datasStatus(salva)
      suspeitosRef.current.delete(chave)
      atualRef.current.aplicar(alvo.id, dados, { tipo: 'resposta', enviado, retornado: salva.atualizado_em })
      fecharDialogo()
      const inicio = inicioAgendado({ ...alvo, ...dados })
      setAviso({
        tipo: 'sucesso',
        texto: `Campanha ${alvo.status === 'RASCUNHO' ? 'publicada' : 'reativada'} com sucesso.` +
          (inicio ? ` Início programado para ${inicio} (horário de Brasília).` : ''),
      })
    } catch (e) {
      if (!vigente()) return
      // Conflito é resultado conhecido (sem gravação): fecha e não reenvia.
      if (ehEdicaoConcorrente(e)) {
        suspeitosRef.current.delete(chave)
        fecharDialogo()
        const texto = atualRef.current.aoConflito(alvo.id, e.message)
        if (texto) setAviso({ tipo: 'erro', texto })
        return
      }
      const mensagem = mensagemErroPublicacao(e)
      if (mensagem === ERRO_INCERTO) setErro(ERRO_INCERTO_CAMPANHA)
      else {
        // Recusa do backend não mudou o status.
        suspeitosRef.current.delete(chave)
        setErro(mensagem)
      }
    } finally {
      pendentesRef.current.delete(chave)
      // Resposta descartada, mas a tela ainda mostra a mesma campanha: só o GET.
      if (!vigente() && montadoRef.current && atualRef.current.chave === chave) conferir()
      if (tentativaRef.current === tentativa) {
        tentativaRef.current = null
        setPublicando(false)
      }
    }
  }

  const aberto = podeEscrever && dialogo?.contexto === contexto ? dialogo.alvo : null
  const incerto = suspeitosRef.current.has(chave) && !pendentesRef.current.has(chave)
  const rotulo = aberto?.status === 'INATIVA' ? 'Reativar' : 'Publicar'

  return {
    solicitar,
    publicando,
    conferindo,
    incerto,
    aviso,
    limparAviso: () => setAviso(null),
    // Para desabilitar controles; `bloqueado()` é a guarda síncrona dos handlers.
    ocupado: Boolean(aberto) || conferindo,
    bloqueado: () => dialogoAbertoRef.current || conferenciaRef.current !== null,
    dialogo: aberto && {
      title: `${rotulo} "${aberto.nome_interno}"?`,
      description: descricaoPublicacao(aberto),
      confirmLabel: incerto ? 'Conferir status' : `${rotulo} campanha`,
      loading: publicando || conferindo,
      erro,
      onConfirm: incerto ? conferir : confirmar,
      onCancel: () => {
        if (tentativaRef.current) return
        fecharDialogo()
        // Resultado incerto: Cancelar, Escape e fundo também só conferem.
        if (suspeitosRef.current.has(chave)) conferir()
      },
    },
  }
}
