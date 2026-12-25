// JORNADA-E02 — regras puras da duplicação de Jornada. HTTP, RBAC, bloqueio de escrita do tenant, validações de
// referência/sistema (as MESMAS da criação), limite do plano, slug e a gravação atômica ficam em controllers/jornadas.ts
// (`duplicar`). Aqui: o que é copiado e o que nasce zerado.
//
// Copiado: configuração, sistema (ou "todos"), segmentação, pacotes e etapas (ordem, requisitos, ativo, referências
// EXISTENTES a tour/campanha — o recurso apontado nunca é duplicado). Nunca copiado: id, slug, timestamps, eventos,
// progresso, execuções, feedbacks e confirmações (nada disso é lido) — e a cópia nasce SEMPRE inativa.

export const PREFIXO_TITULO_COPIA = 'Cópia de '

export function tituloCopiaJornada(titulo: string): string {
  return `${PREFIXO_TITULO_COPIA}${titulo.trim()}`
}

interface EtapaOriginal {
  titulo: string
  descricao: string | null
  tipo: string
  tour_id: string | null
  campanha_id: string | null
  url: string | null
  texto_cta: string | null
  abrir_nova_aba: boolean
  obrigatoria: boolean
  ativo: boolean
}

interface BlocoOriginal {
  titulo: string
  descricao: string | null
  obrigatorio: boolean
  ativo: boolean
  etapas: EtapaOriginal[]
}

export interface JornadaOriginal {
  titulo: string
  descricao: string | null
  permitir_refazer: boolean
  permitir_pacotes_fora_ordem: boolean
  feedback_habilitado: boolean
  segmentar_cliente_ids: string[]
  segmentar_unidade_ids: string[]
  segmentar_perfis: string[]
  segmentar_usuario_tipos: string[]
  segmentar_estados: string[]
  segmentar_dominios: string[]
  sistema_id: string | null
  blocos: BlocoOriginal[]
}

// Pacotes/etapas já ordenados (por `ordem`) no formato de entrada que a criação valida (null → ausente; SEM ids, para que
// os registros copiados recebam ids novos e `idsDuplicados` nunca dispare). Ordem original preservada pela posição.
export function blocosParaValidacao(original: Pick<JornadaOriginal, 'blocos'>) {
  return original.blocos.map(b => ({
    titulo: b.titulo,
    descricao: b.descricao ?? undefined,
    obrigatorio: b.obrigatorio,
    ativo: b.ativo,
    etapas: b.etapas.map(e => ({
      titulo: e.titulo,
      descricao: e.descricao ?? undefined,
      tipo: e.tipo,
      tour_id: e.tour_id ?? undefined,
      campanha_id: e.campanha_id ?? undefined,
      url: e.url ?? undefined,
      texto_cta: e.texto_cta ?? undefined,
      abrir_nova_aba: e.abrir_nova_aba,
      obrigatoria: e.obrigatoria,
      ativo: e.ativo,
    })),
  }))
}

// Campos da própria jornada na cópia (sem `blocos`, montados pela criação a partir da lista validada).
export function dadosJornadaCopia(original: JornadaOriginal, tenantId: string, slug: string) {
  return {
    tenant_id: tenantId,
    slug,
    titulo: tituloCopiaJornada(original.titulo),
    descricao: original.descricao,
    ativo: false as const, // SEMPRE inativa: ativar é decisão explícita (limite, referências executáveis e bloqueios do tenant)
    permitir_refazer: original.permitir_refazer,
    permitir_pacotes_fora_ordem: original.permitir_pacotes_fora_ordem,
    feedback_habilitado: original.feedback_habilitado, // só a configuração; respostas (EventoJornada) nunca são copiadas
    segmentar_cliente_ids: [...original.segmentar_cliente_ids],
    segmentar_unidade_ids: [...original.segmentar_unidade_ids],
    segmentar_perfis: [...original.segmentar_perfis],
    segmentar_usuario_tipos: [...original.segmentar_usuario_tipos],
    segmentar_estados: [...original.segmentar_estados],
    segmentar_dominios: [...original.segmentar_dominios],
    sistema_id: original.sistema_id,
  }
}
