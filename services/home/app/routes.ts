import { index, route, type RouteConfig } from '@react-router/dev/routes';

export default [
  route('admin', 'routes/admin-layout.tsx', [
    index('routes/admin.tsx'),
    route('pipelines', 'routes/admin-pipelines.tsx'),
  ]),
  route('sign-in', 'routes/sign-in.tsx'),
  route('api/auth/*', 'routes/auth.ts'),
  route('admin/preview', 'routes/admin-preview.tsx'),
  route('docs', 'routes/docs.tsx'),
] satisfies RouteConfig;
