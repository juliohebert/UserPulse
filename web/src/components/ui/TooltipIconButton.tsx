import type { ReactNode } from 'react'
import { Tooltip } from './Tooltip'

// Botão só-ícone com tooltip (ver Tooltip). `onClick` é opcional: com ele, é
// uma ação (editar/duplicar/excluir); sem ele, é ajuda explicativa pura, que
// abre e fecha por clique/toque.
export function TooltipIconButton({
  label,
  ariaLabel,
  onClick,
  disabled,
  className,
  // Opcional: troca a largura/quebra padrão do balão (ex.: textos longos com
  // quebras de linha no dashboard de campanha).
  tooltipClassName,
  children,
}: {
  label: string
  ariaLabel: string
  onClick?: () => void
  disabled?: boolean
  className: string
  tooltipClassName?: string
  children: ReactNode
}) {
  return (
    <Tooltip label={label} toggleOnClick={!onClick} tooltipClassName={tooltipClassName}>
      <button type="button" onClick={onClick} disabled={disabled} aria-label={ariaLabel} className={className}>
        {children}
      </button>
    </Tooltip>
  )
}
