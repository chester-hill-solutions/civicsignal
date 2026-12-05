import { loadProcurementEntry } from './procurement-entry.server';
import type { Route } from './+types/procurement-entry';

export async function loader(args: Route.LoaderArgs) {
  return loadProcurementEntry(args);
}
