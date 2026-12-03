import { createContext } from 'react-router';
import type { createAppAuth } from '../../../src/web/auth.server';

export type AppEnv = Parameters<typeof createAppAuth>[0] & {
  STAGING_PUBLICATIONS?: R2Bucket;
  CIVICSIGNAL_API?: Fetcher;
};

export const appEnv = createContext<AppEnv>();
