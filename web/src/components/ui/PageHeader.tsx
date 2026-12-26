import type { ReactNode } from 'react'
import { Button } from './Button'

export interface ListHeaderAction {
  label: string
  onClick: () => void
  icon?: string // nome Material Symbols
}

interface ListPageHeaderProps {
  title: string
  description?: ReactNode
  secondaryActions?: ListHeaderAction[] // ghost, tamanho padrão
  primaryAction?: ListHeaderAction // gradient lg; ícone padrão "add"
}

// Cabeçalho único das listagens (Tours, Campanhas, Jornadas) e de Conexões MCP. Em celular as ações empilham em largura total
// (fullWidthMobile); sm–lg ficam lado a lado abaixo do título; xl+ à direita. Sem ações não renderiza o contêiner.
// Quem chama decide permissões/limites: só passa as ações que o usuário pode ver e mantém os próprios handlers.
const icone = (nome: string) => <span className="material-symbols-outlined text-[18px]">{nome}</span>

export function ListPageHeader({ title, description, secondaryActions = [], primaryAction }: ListPageHeaderProps) {
  const temAcoes = secondaryActions.length > 0 || Boolean(primaryAction)
  return (
    <div className="px-5 py-4 border-b border-outline-variant/30 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
      <div className="min-w-0">
        <h3 className="text-title-lg font-bold text-on-surface">{title}</h3>
        {description && <p className="mt-0.5 text-body-md text-on-surface-variant">{description}</p>}
      </div>
      {temAcoes && (
        <div className="flex flex-col sm:flex-row gap-2 w-full xl:w-auto shrink-0">
          {secondaryActions.map(acao => (
            <Button key={acao.label} variant="ghost" onClick={acao.onClick} fullWidthMobile iconLeft={acao.icon ? icone(acao.icon) : undefined}>
              {acao.label}
            </Button>
          ))}
          {primaryAction && (
            <Button variant="gradient" size="lg" onClick={primaryAction.onClick} fullWidthMobile iconLeft={icone(primaryAction.icon ?? 'add')}>
              {primaryAction.label}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

interface PageHeaderProps {
  title: string
  description?: ReactNode
  actions?: ReactNode
  className?: string
}

export function PageHeader({ title, description, actions, className = '' }: PageHeaderProps) {
  return (
    <div className={`flex flex-col sm:flex-row sm:items-start justify-between gap-4 mb-5 ${className}`}>
      <div className="min-w-0">
        <h2 className="text-headline-lg font-bold text-on-surface leading-tight break-words">{title}</h2>
        {description && (
          <p className="text-body-lg text-on-surface-variant mt-0.5">{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap gap-2 shrink-0">{actions}</div>}
    </div>
  )
}
