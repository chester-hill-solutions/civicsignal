import type { PolicyWatchStateKind } from '../../../src/web/policy-watch-state';
import type { StatusTone } from '../components/ui/status-badge';

/**
 * One tone per watch state, shared by every surface that renders one.
 * The visible label stays with the surface's copy module; this map carries
 * only the meaning the old status dot encoded.
 */
export const watchStateTone: Record<PolicyWatchStateKind, StatusTone> = {
  watching: 'ok',
  'saved-not-watching': 'muted',
  'not-watching-exclusions': 'warn',
  'watching-with-exclusions': 'danger',
};
