import { index, route, type RouteConfig } from '@react-router/dev/routes';

export default [
  route(':lang/record/:chainId', 'routes/procurement-record.tsx'),
  route('admin', 'routes/admin-layout.tsx', [
    index('routes/admin.tsx'),
    route('pipelines', 'routes/admin-pipelines.tsx'),
  ]),
  route('workspaces', 'routes/workspace-layout.tsx', [
    index('routes/workspaces.tsx'),
    route(':workspaceId', 'routes/workspace-scope.tsx', [
      index('routes/workspace-home.tsx'),
      route('calendar', 'routes/workspace-calendar.tsx'),
      route('watchlist', 'routes/workspace-watchlist.tsx'),
      route('records', 'routes/workspace-source-records.tsx'),
      route('sources', 'routes/workspace-sources.tsx'),
      route('briefings', 'routes/workspace-briefings.tsx'),
      route('members', 'routes/workspace-members.tsx'),
      route('files', 'routes/workspace-files.tsx'),
      route('files/setup', 'routes/workspace-policy-setup.tsx'),
      route('files/:fileId', 'routes/policy-file.tsx'),
      route('files/:fileId/brief', 'routes/policy-brief.tsx'),
      route('files/:fileId/briefs', 'routes/policy-saved-briefs.tsx'),
      route('files/:fileId/briefs/:briefId', 'routes/policy-saved-brief.tsx'),
      route('files/:fileId/watch', 'routes/policy-watch.tsx'),
      route('files/:fileId/gazette', 'routes/policy-gazette.tsx'),
    ]),
  ]),
  route('sign-in', 'routes/sign-in.tsx'),
  route('api/auth/*', 'routes/auth.ts'),
  route('admin/preview', 'routes/admin-preview.tsx'),
  route('admin/pipelines/preview', 'routes/admin-pipelines-preview.tsx'),
  route('docs', 'routes/docs.tsx'),
] satisfies RouteConfig;
