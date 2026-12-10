import type { ReactNode } from "react"

import { cn } from "../../lib/utils"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "./empty"

type WorkspaceEmptyProps = {
  /** The state's headline, from the surface's copy module. */
  title: ReactNode
  /** Optional supporting line. */
  description?: ReactNode
  /** Optional next step: a link or button supplied by the caller. */
  action?: ReactNode
  className?: string
}

/**
 * The empty and unavailable pattern for workspace surfaces, on the Empty
 * primitive. Callers keep their copy, ids and roles; this fixes only the shape.
 */
function WorkspaceEmpty({ title, description, action, className }: WorkspaceEmptyProps) {
  // The hook class sits on a wrapper, not on Empty: the primitive keeps its own
  // grammar, and surface CSS keeps a stable parent to scope itself to.
  return (
    <div className={cn("workspace-empty", className)}>
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{title}</EmptyTitle>
          {description != null && <EmptyDescription>{description}</EmptyDescription>}
        </EmptyHeader>
        {action != null && <EmptyContent>{action}</EmptyContent>}
      </Empty>
    </div>
  )
}

export { WorkspaceEmpty, type WorkspaceEmptyProps }
