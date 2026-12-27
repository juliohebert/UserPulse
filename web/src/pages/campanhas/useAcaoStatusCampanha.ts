import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { del, get, post } from '../../services/api'
import type { Campanha } from '../../types'
import { useAuth } from '../../hooks/useAuth'
import { escopoListas } from '../../utils/memoriaListas'
import { getStatus } from './campanhaForm.utils'
import {
  CONFERENCIA_FALHOU, ERRO_INCERTO_STATUS, motivoRecusaStatus, resultadoConferenciaStatus, type AcaoStatus,
} from './publicacao'
import type { AvisoPublicacao, DatasStatus } from './usePublicacaoCampanha'

// Desativar e Encerrar (listagem, editor e Dashboard): uma ação por vez e, sem resposta, só GET.

// `ativo` é o campo legado que a API ainda devolve (fora do tipo Campanha): acompanha o status.
export type DadosStatus = Partial<DatasStatus> & { ativo?: boolean }

const SUCESSO: Record<AcaoStatus, string> = {
  desativar: 'Campanha desativada com sucesso.',
  encerrar: 'Campanha encerrada com sucesso.',
}

type Dialogo = { acao: AcaoStatus; alvo: Campanha; contexto: string }

const dadosStatus = ({ status, data_inicio, data_fim }: Campanha): DadosStatus =>
  ({ status, ativo: status === 'ATIVA', data_inicio, data_fim })

export function useAcaoStatusCampanha({ rota, podeEscrever, impedimento, aplicar }: {
  // Tela e alvo dela (ex.: id do editor).
  rota: string
  podeEscrever: boolean
  impedimento?: () => string | null
  // Recebe só status e datas persistidos.
  aplicar: (id: string, dados: DadosStatus) => void
}) {
  const { user } = useAuth()
  const { key: entrada } = useLocation()
  const conta = `${user?.id}:${user?.tenant.id}`
  // Conta, permissão ou rota diferentes: nada é reconsultado nem aplicado.
  const escopo = `${conta}:${escopoListas(user, 'CAMPANHAS')}:${podeEscrever}:${rota}`
  // Só a entrada diferente (mesma rota): a resposta é descartada e conferida por GET.
  const contexto = `${escopo}:${entrada}`

  const [dialogo, setDialogo] = useState<Dialogo | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [conferindo, setConferindo] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<AvisoPublicacao | null>(null)

  // A geração distingue um escopo que saiu e voltou.
  const escopoRef = useRef({ escopo, geracao: 0 })
  if (escopoRef.current.escopo !== escopo) escopoRef.current = { escopo, geracao: escopoRef.current.geracao + 1 }
  const atualRef = useRef({ contexto, conta, aplicar })
  atualRef.current = { contexto, conta, aplicar }
  // Guardas síncronas: o estado do React chega tarde para duplo clique e teclado.
  const dialogoRef = useRef<Dialogo | null>(null)
  const enviandoRef = useRef<string | null>(null)
  const conferindoRef = useRef(false)
  // Por conta e campanha: escrita enviada e ainda sem resultado conhecido nesta tela.
  const incertasRef = useRef(new Map<string, { acao: AcaoStatus; id: string; nome: string }>())
  const montadoRef = useRef(true)

  const chaveDe = (id: string) => `${atualRef.current.conta}:${id}`
  const incertaDe = (id: string) => incertasRef.current.has(chaveDe(id))

  const abrir = (novo: Dialogo | null) => {
    dialogoRef.current = novo
    setDialogo(novo)
    setErro(null)
  }

  useEffect(() => {
    abrir(null)
    setAviso(null)
  }, [contexto])

  useEffect(() => {
    montadoRef.current = true
    return () => { montadoRef.current = false }
  }, [])

  const marcarContexto = () => {
    const { contexto } = atualRef.current
    const { geracao } = escopoRef.current
    return {
      mesmoEscopo: () => montadoRef.current && escopoRef.current.geracao === geracao,
      vigente: () => montadoRef.current && escopoRef.current.geracao === geracao && atualRef.current.contexto === contexto,
    }
  }

  // Só GET. Se falhar, o alvo segue bloqueado para escritas.
  const conferir = async (id: string) => {
    const chave = chaveDe(id)
    const incerta = incertasRef.current.get(chave)
    if (!incerta || conferindoRef.current || enviandoRef.current === chave) return
    const { vigente } = marcarContexto()
    conferindoRef.current = true
    setConferindo(true)
    setAviso(null)
    try {
      const persistida = await get<Campanha>(`/campanhas/${id}`)
      if (!vigente()) return
      incertasRef.current.delete(chave)
      atualRef.current.aplicar(id, dadosStatus(persistida))
      abrir(null)
      setAviso(resultadoConferenciaStatus(incerta.acao, persistida))
    } catch {
      if (!vigente()) return
      if (dialogoRef.current) setErro(CONFERENCIA_FALHOU)
      else setAviso({ tipo: 'erro', texto: CONFERENCIA_FALHOU })
    } finally {
      conferindoRef.current = false
      if (montadoRef.current) setConferindo(false)
    }
  }

  const ocupada = () => dialogoRef.current !== null || enviandoRef.current !== null || conferindoRef.current

  const solicitar = (acao: AcaoStatus, alvo: Campanha) => {
    if (!podeEscrever || ocupada()) return
    setAviso(null)
    abrir({ acao, alvo, contexto })
    if (incertaDe(alvo.id)) conferir(alvo.id)
  }

  const confirmar = async () => {
    const atual = dialogoRef.current
    if (!podeEscrever || !atual || enviandoRef.current || atual.contexto !== atualRef.current.contexto) return
    const { acao, alvo } = atual
    if (incertaDe(alvo.id)) return conferir(alvo.id)
    const motivo = impedimento?.()
    if (motivo) {
      setErro(motivo)
      return
    }
    const chave = chaveDe(alvo.id)
    const { mesmoEscopo, vigente } = marcarContexto()
    enviandoRef.current = chave
    incertasRef.current.set(chave, { acao, id: alvo.id, nome: alvo.nome_interno })
    setEnviando(true)
    setErro(null)
    let dados: DadosStatus | null = null
    let recusa: string | null = null
    try {
      if (acao === 'encerrar') dados = dadosStatus(await post<Campanha>(`/campanhas/${alvo.id}/encerrar`, {}))
      else {
        await del(`/campanhas/${alvo.id}`)
        dados = { status: 'INATIVA', ativo: false }
      }
    } catch (e) {
      recusa = motivoRecusaStatus(acao, e)
    }
    enviandoRef.current = null
    if (montadoRef.current) setEnviando(false)
    const conhecido = dados !== null || recusa !== null
    if (!mesmoEscopo()) {
      if (conhecido) incertasRef.current.delete(chave)
      return
    }
    // Nova entrada na mesma rota: só o GET, sem aplicar a resposta antiga.
    if (!vigente()) return conferir(alvo.id)
    if (conhecido) incertasRef.current.delete(chave)
    if (dados) {
      atualRef.current.aplicar(alvo.id, dados)
      abrir(null)
      setAviso({ tipo: 'sucesso', texto: SUCESSO[acao] })
    } else setErro(recusa ?? ERRO_INCERTO_STATUS)
  }

  const cancelar = () => {
    if (enviandoRef.current) return
    const id = dialogoRef.current?.alvo.id
    abrir(null)
    // Resultado incerto: Cancelar, Escape e fundo também só conferem.
    if (id) conferir(id)
  }

  const aberto = podeEscrever && dialogo?.contexto === contexto ? dialogo : null
  const incerto = Boolean(aberto && incertaDe(aberto.alvo.id) && enviandoRef.current !== chaveDe(aberto.alvo.id))
  const agendada = aberto ? getStatus(aberto.alvo) === 'agendada' : false

  return {
    solicitar,
    conferir,
    ocupada,
    // Para desabilitar controles; `ocupada()` é a guarda dos handlers.
    ocupado: Boolean(aberto) || enviando || conferindo,
    conferindo,
    incertaDe,
    // Alvos desta conta aguardando conferência, para oferecer "Conferir status".
    incertas: podeEscrever
      ? [...incertasRef.current].filter(([chave]) => chave.startsWith(`${conta}:`) && chave !== enviandoRef.current).map(([, v]) => v)
      : [],
    aviso,
    limparAviso: () => setAviso(null),
    incerto,
    dialogo: aberto && {
      title: `${aberto.acao === 'desativar' ? 'Desativar' : 'Encerrar'} "${aberto.alvo.nome_interno}"?`,
      description: aberto.acao === 'encerrar'
        ? 'A vigência termina agora — ela para de ser exibida para os usuários, mas continua ATIVA (diferente de desativar) e o histórico de respostas é preservado.'
        : agendada
          ? 'Ela ainda não começou, por isso não pode ser encerrada. Desativar impede a exibição e mantém o período configurado.'
          : 'Ela deixará de ser exibida para os usuários, mas o histórico de respostas será preservado.',
      confirmLabel: incerto ? 'Conferir status' : aberto.acao === 'desativar' ? 'Desativar campanha' : 'Encerrar campanha',
      variant: 'danger' as const,
      loading: enviando || conferindo,
      erro,
      onConfirm: confirmar,
      onCancel: cancelar,
    },
  }
}
