import type { ReactNode } from "react"

type SectionHeaderProps = {
  /** Heading id. Sections point their aria-labelledby at it. */
  id: string
  title: ReactNode
  /** Optional count, rendered verbatim in a muted span after the title. */
  count?: ReactNode
  /** Optional action (a Link or Button) supplied by the caller. */
  action?: ReactNode
  level?: "h2" | "h3"
}

/**
 * One header shape for workspace surfaces: the section heading, an optional
 * muted count and an optional caller-supplied action. The id stays on the
 * heading because it is the aria-labelledby target, and the count stays a
 * sibling so it never joins the section's accessible name.
 */
function SectionHeader({ id, title, count, action, level = "h2" }: SectionHeaderProps) {
  const Heading = level
  return (
    <header data-slot="section-header">
      <Heading id={id}>{title}</Heading>
      {count != null && (
        <span data-slot="section-header-count" className="text-muted-foreground">
          {count}
        </span>
      )}
      {action}
    </header>
  )
}

export { SectionHeader, type SectionHeaderProps }
