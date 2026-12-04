import { index, route, type RouteConfig } from '@react-router/dev/routes';

export default [
  route('admin', 'routes/admin-layout.tsx', [
    index('routes/admin.tsx'),
    route('pipelines', 'routes/admin-pipelines.tsx'),
  ]),
  route('workspaces', 'routes/workspace-layout.tsx', [
    index('routes/workspaces.tsx'),
    route(':workspaceId', 'routes/workspace.tsx'),
    route(':workspaceId/members', 'routes/workspace-members.tsx'),
    route(':workspaceId/files/:fileId', 'routes/policy-file.tsx'),
    route(':workspaceId/files/:fileId/brief', 'routes/policy-brief.tsx'),
    route(':workspaceId/files/:fileId/briefs', 'routes/policy-saved-briefs.tsx'),
    route(':workspaceId/files/:fileId/briefs/:briefId', 'routes/policy-saved-brief.tsx'),
    route(':workspaceId/files/:fileId/watch', 'routes/policy-watch.tsx'),
    route(':workspaceId/files/:fileId/gazette', 'routes/policy-gazette.tsx'),
  ]),
  route('sign-in', 'routes/sign-in.tsx'),
  route('api/auth/*', 'routes/auth.ts'),
  route('admin/preview', 'routes/admin-preview.tsx'),
  route('docs', 'routes/docs.tsx'),
] satisfies RouteConfig;
