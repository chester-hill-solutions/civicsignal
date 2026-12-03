import { createAppAuth } from '../../../../src/web/auth.server';
import { appEnv } from '../env.server';
import type { Route } from './+types/auth';

export function loader({ request, context }: Route.LoaderArgs) {
  return createAppAuth(context.get(appEnv)).handler(request);
}

export function action({ request, context }: Route.ActionArgs) {
  return createAppAuth(context.get(appEnv)).handler(request);
}
