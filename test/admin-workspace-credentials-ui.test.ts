import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const routeSource = readFileSync(new URL('../services/home/app/routes/admin-settings.tsx', import.meta.url), 'utf8');
const componentSource = readFileSync(new URL('../services/home/app/admin-workspace-credentials.tsx', import.meta.url), 'utf8');
const serviceSource = readFileSync(new URL('../src/admin/workspace-credentials.server.ts', import.meta.url), 'utf8');

function section(source: string, start: string, end: string) {
  const startAt = source.indexOf(start);
  const endAt = source.indexOf(end, startAt + start.length);
  if (startAt < 0 || endAt < 0) throw new Error('Missing source boundary: ' + start);
  return source.slice(startAt, endAt);
}

describe('admin workspace retrieval credential UI contract', () => {
  it('requires authenticated staff and a same-origin signed preview before applying a credential action', () => {
    const actionSource = section(routeSource, 'export async function action', 'export function shouldRevalidate');
    expect(routeSource.match(/createAppAuth\(env\)\.requireStaff\(request, url\)/gu)).toHaveLength(2);
    expect(actionSource.indexOf('requireStaff')).toBeLessThan(actionSource.indexOf("request.headers.get('Origin')"));
    expect(actionSource.indexOf("request.headers.get('Origin')")).toBeLessThan(actionSource.indexOf("intent === 'workspace-credentials'"));
    expect(routeSource).toContain('crypto.subtle.verify(\'HMAC\', key, signature');
    expect(routeSource).toContain('issueWorkspaceRetrievalCredential(env, actor');
    expect(routeSource).toContain('revokeWorkspaceRetrievalCredential(env, actor');
    expect(componentSource).toContain('value="workspace-credentials"');
    expect(componentSource).toContain('value="preview"');
    expect(componentSource).toContain('value="apply"');
    expect(componentSource).toContain('name="receipt"');
    expect(componentSource).toContain('name="expiresAt"');
  });

  it('never renders a secret value or accepts a pasted secret in the portal', () => {
    expect(componentSource).toContain('never shown here');
    expect(componentSource).not.toMatch(/name="(?:secret|key|token|credentialValue)"/u);
    expect(componentSource).not.toContain('rawKey');
    expect(componentSource).not.toContain('created.rawKey');
    expect(routeSource).not.toContain('rawKey');
    expect(serviceSource).not.toContain('console.');
    expect(serviceSource).not.toMatch(/reason\s*[:=].*rawKey/u);
  });

  it('labels EN/FR states and offers audit history, workspace selection and issue/replace/revoke controls', () => {
    for (const text of [
      'Workspace retrieval credentials', 'Identifiants de récupération des espaces',
      'Only metadata and audit history are displayed', 'Seuls les métadonnées et l’historique sont affichés',
      'Issue credential', 'Replace credential', 'Revoke credential',
      'Émettre l’identifiant', 'Remplacer l’identifiant', 'Révoquer l’identifiant',
      'Credential audit history', 'Historique des identifiants',
      'role="alert"', 'role="status"', 'aria-busy=',
    ]) expect(componentSource).toContain(text);
  });
});
