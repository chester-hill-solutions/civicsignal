import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime } from '../services/home/app/policy-file-feed-copy';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { PolicyFileWorkflow, workflowCopy, type PolicyFileWorkflowProps } from '../services/home/app/policy-file-workflow';
import type { PolicyEventWorkflowState, PolicyWorkflowMember } from '../src/web/policy-file-workflow.server';

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return 'fn:' + value.length;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

const workspaceId = 'ws';
const fileId = 'file-1';
const eventId = 'evt-1';
const position = 1;
const members: PolicyWorkflowMember[] = [
  { userId: 'u-amara', name: 'Amara Owner' },
  { userId: 'u-bao', name: 'Bao Backup' },
];

const openState: PolicyEventWorkflowState = {
  eventId, position, status: 'open',
  assignee: { userId: 'u-amara', name: 'Amara Owner', eligible: true },
  backup: { userId: 'u-bao', name: 'Bao Backup', eligible: true },
  dueDate: '2026-12-24',
  resolved: null,
  history: [{
    sequence: 1, action: 'assign', actor: { userId: 'u-bao', name: 'Bao Backup' },
    createdAt: '2026-12-17T15:00:00.000Z',
    assignee: { userId: 'u-amara', name: 'Amara Owner', eligible: true },
    backup: { userId: 'u-bao', name: 'Bao Backup', eligible: true },
    dueDate: '2026-12-24', outcome: null,
  }],
  historyTruncated: false,
};

const resolvedState: PolicyEventWorkflowState = {
  eventId, position, status: 'resolved',
  assignee: { userId: 'u-amara', name: 'Amara Owner', eligible: true },
  backup: { userId: 'u-former', name: 'Former Backup', eligible: false },
  dueDate: '2026-12-24',
  resolved: {
    outcome: 'Committee follow-up completed.',
    actor: { userId: 'u-bao', name: 'Bao Backup' },
    createdAt: '2026-12-18T15:00:00.000Z',
  },
  history: [
    {
      sequence: 1, action: 'assign', actor: { userId: 'u-bao', name: 'Bao Backup' },
      createdAt: '2026-12-17T15:00:00.000Z',
      assignee: { userId: 'u-amara', name: 'Amara Owner', eligible: true },
      backup: { userId: 'u-bao', name: 'Bao Backup', eligible: true },
      dueDate: '2026-12-24', outcome: null,
    },
    {
      sequence: 2, action: 'resolve', actor: { userId: 'u-bao', name: 'Bao Backup' },
      createdAt: '2026-12-18T15:00:00.000Z', assignee: null, backup: null, dueDate: null,
      outcome: 'Initial outcome.',
    },
    {
      sequence: 3, action: 'reopen', actor: { userId: 'u-amara', name: 'Amara Owner' },
      createdAt: '2026-12-18T16:00:00.000Z', assignee: null, backup: null, dueDate: null, outcome: null,
    },
    {
      sequence: 4, action: 'resolve', actor: { userId: 'u-bao', name: 'Bao Backup' },
      createdAt: '2026-12-18T17:00:00.000Z', assignee: null, backup: null, dueDate: null,
      outcome: 'Committee follow-up completed.',
    },
  ],
  historyTruncated: true,
};

function props(overrides: Partial<PolicyFileWorkflowProps> = {}): PolicyFileWorkflowProps {
  return {
    language: 'en', available: true, state: openState, fileId, eventId, position,
    eventLabel: 'Source-reported event kind · #1', canWrite: false, assignableMembers: members,
    destination: `/workspaces/${workspaceId}?lang=en`, ...overrides,
  };
}

async function renderWorkflow(overrides: Partial<PolicyFileWorkflowProps> = {}) {
  const language = overrides.language ?? 'en';
  const path = `/workspaces/${workspaceId}`;
  const handler = createStaticHandler([{
    path,
    Component: () => createElement(PolicyFileWorkflow, props(overrides)),
  }]);
  const context = await handler.query(new Request(`https://civicsignal.test${path}?lang=${language}`));
  if (context instanceof Response) throw new Error('Expected a static workflow route context');
  return renderToStaticMarkup(createElement(StaticRouterProvider, {
    router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
  }));
}

describe('S8 shared workflow UI contract', () => {
  const source = readFileSync(new URL('../services/home/app/policy-file-workflow.tsx', import.meta.url), 'utf8');
  const surfacesCss = readFileSync(new URL('../services/home/app/workspace-surfaces.css', import.meta.url), 'utf8');
  const homeCss = readFileSync(new URL('../services/home/app/workspace-home.css', import.meta.url), 'utf8');

  it('keeps EN and FR copy in parity with explicit personal-unread separation and no legal-effect or deadline invention', () => {
    expect(copyShape(workflowCopy.fr)).toEqual(copyShape(workflowCopy.en));
    for (const block of [workflowCopy.en, workflowCopy.fr] as Array<Record<string, unknown>>) {
      for (const value of Object.values(block)) {
        if (typeof value === 'string') expect(value.trim().length).toBeGreaterThan(0);
      }
    }
    expect(workflowCopy.en.boundary).toContain('Separate from your personal unread state');
    expect(workflowCopy.fr.boundary).toContain('Distinct de votre état non lu personnel');
    expect(workflowCopy.en.dueHint).toContain('not a legal deadline');
    expect(workflowCopy.fr.dueHint).toContain('ce n’est pas un délai juridique');
    expect(workflowCopy.en.formerMember).toContain('no longer has access');
    const copyText = JSON.stringify(workflowCopy);
    expect(copyText).not.toMatch(/all[- ]clear|\bverified\b|\blate\b|vérifié|retard/iu);
    expect(source).toContain('export const workflowCopy');
  });

  it('renders the reader summary with owner, backup, due date, status and history without forms', async () => {
    const html = await renderWorkflow({ canWrite: false });
    expect(html).toContain('Shared assignment and resolution');
    expect(html).toContain('Amara Owner');
    expect(html).toContain('Bao Backup');
    expect(html).toContain(`<time dateTime="2026-12-24">${formatDate('2026-12-24', 'en')}</time>`);
    expect(html).toContain('Open');
    expect(html).toContain('Shared workflow history');
    expect(html).toContain('Assigned');
    expect(html).toContain('Separate from your personal unread state.');
    expect(html).not.toContain('<form');
    expect(html).not.toContain('<select');
    expect(html).not.toContain('<textarea');
    expect(html).not.toContain('name="intent"');
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('aria-live');
  });

  it('shows former-member eligibility clearly and treats a null state as unassigned and open', async () => {
    const former = await renderWorkflow({ state: { ...openState, backup: { userId: 'u-former', name: 'Former Backup', eligible: false } } });
    expect(former).toContain('Former Backup · Former member — no longer has access');
    const nullState = await renderWorkflow({ state: null });
    expect(nullState).toContain('Unassigned');
    expect(nullState).toContain('No backup');
    expect(nullState).toContain('No due date');
    expect(nullState).toContain('Open');
    expect(nullState).not.toContain('Shared workflow history');
  });

  it('renders resolved outcome, resolver, formatted time and newest-first history with truncation note', async () => {
    const html = await renderWorkflow({ state: resolvedState, canWrite: false });
    expect(html).toContain('Resolved');
    expect(html).toContain('Committee follow-up completed.');
    expect(html).toContain('Bao Backup');
    expect(html).toContain(`<time dateTime="2026-12-18T17:00:00.000Z">${formatDateTime('2026-12-18T17:00:00.000Z', 'en')}</time>`);
    expect(html).toContain('Initial outcome.');
    expect(html).toContain('Older shared workflow changes are not shown.');
    const reopened = html.indexOf('Reopened');
    const assigned = html.indexOf('>Assigned<');
    expect(reopened).toBeGreaterThanOrEqual(0);
    expect(assigned).toBeGreaterThanOrEqual(0);
    expect(reopened).toBeLessThan(assigned);
    expect(html).not.toContain('<form');
  });

  it('renders editor assign and resolve forms with only structural hidden fields and bounded outcome', async () => {
    const html = await renderWorkflow({ canWrite: true, assignableMembers: members });
    expect(html).toContain('Assign owner and due date');
    expect(html).toContain('Resolve event');
    expect(html).toContain('value="assign-event"');
    expect(html).toContain('value="resolve-event"');
    expect(html).toContain('name="fileId" value="' + fileId + '"');
    expect(html).toContain('name="eventId" value="' + eventId + '"');
    expect(html).toContain('name="position" value="' + position + '"');
    expect(html).toContain('action="/workspaces/' + workspaceId + '?lang=en"');
    expect(html).toMatch(/<label for="([^"]+)">Owner \(required\)<\/label>/u);
    expect(html).toContain('name="assigneeUserId" required=""');
    expect(html).toContain('<option value="u-amara" selected="">Amara Owner</option>');
    expect(html).toContain('name="backupUserId"');
    expect(html).toContain('<option value="">No backup</option>');
    const dueInput = /<input[^>]*name="dueDate"[^>]*>/u.exec(html)?.[0] ?? '';
    expect(dueInput).toContain('type="date"');
    expect(dueInput).toContain('value="2026-12-24"');
    expect(html).toContain('name="outcome"');
    expect(html).toMatch(/name="outcome"[^>]*required=""[^>]*maxlength="1000"/iu);
    expect(html.match(/<form/g)).toHaveLength(2);
    expect(html).not.toContain('name="body"');
    expect(html).not.toContain('name="readState"');
    expect(html).not.toContain('name="readAt"');
    expect(html).not.toContain('name="eventText"');
    expect(html).toContain('Source-reported event kind · #1');
  });

  it('does not invent a due date and shows reopen only for resolved events', async () => {
    const noDue = await renderWorkflow({
      canWrite: true,
      state: { ...openState, dueDate: null, history: [] },
    });
    expect(noDue).toContain('No due date');
    expect(noDue).not.toMatch(/name="dueDate"[^>]*value="\d{4}-/u);
    expect(noDue).not.toContain('value="reopen-event"');

    const resolved = await renderWorkflow({ canWrite: true, state: resolvedState });
    expect(resolved).toContain('value="reopen-event"');
    expect(resolved).not.toContain('value="assign-event"');
    expect(resolved).not.toContain('value="resolve-event"');
    expect(resolved.match(/<form/g)).toHaveLength(1);
    expect(resolved).toContain('Reopening keeps earlier resolutions in the shared history.');
  });

  it('gives viewers no controls and falls back honestly when workflow is unavailable', async () => {
    const viewer = await renderWorkflow({ canWrite: false });
    expect(viewer).not.toContain('<form');
    expect(viewer).not.toContain('<select');
    expect(viewer).not.toContain('name="intent"');

    const unavailable = await renderWorkflow({ available: false, canWrite: true });
    expect(unavailable).toContain('Shared assignment is temporarily unavailable.');
    expect(unavailable).not.toContain('<form');
    expect(unavailable).not.toContain('<select');
    expect(unavailable).not.toContain('<button');
    expect(unavailable).not.toContain('name="intent"');
    expect(unavailable).not.toContain('role="status"');
    expect(unavailable).not.toContain('role="alert"');

    const fr = await renderWorkflow({ language: 'fr', available: false, canWrite: true });
    expect(fr).toContain('L’attribution partagée est temporairement indisponible.');
    expect(fr).not.toContain('<form');
  });

  it('renders French reader and editor labels with the same labels and context', async () => {
    const fr = await renderWorkflow({ language: 'fr', canWrite: true, state: openState });
    expect(fr).toContain('Attribution et résolution partagées');
    expect(fr).toContain('Responsable');
    expect(fr).toContain('Suppléant');
    expect(fr).toContain('Échéance');
    expect(fr).toContain('Ouvert');
    expect(fr).toContain('Attribuer un responsable et une échéance');
    expect(fr).toContain('Résoudre l’événement');
    expect(fr).toContain('Résultat de la résolution (obligatoire)');
    expect(fr).toContain('Enregistrer l’attribution');
    expect(fr).toContain('Marquer comme résolu');
    expect(fr).toContain('Source-reported event kind · #1');
  });

  it('announces status and errors only when mounted and uses fetcher forms with pending disabled state', async () => {
    expect(source).toContain("const fetcher = useFetcher<PolicyWorkflowActionResult>();");
    expect(source).toContain('const submitting = fetcher.state !== \'idle\';');
    expect(source).toContain('<fetcher.Form method="post" action={destination}');
    expect(source).toContain('disabled={submitting}');
    expect(source).toContain('role="status"');
    expect(source).toContain('role="alert"');
    expect(source).toContain('function workflowAnnouncement(');
    expect(source).toContain('aria-describedby=');
    expect(source).not.toMatch(/role="(status|alert)"[^>]*>\s*<\/p>/u);
    const idle = await renderWorkflow({ canWrite: true });
    expect(idle).not.toContain('role="status"');
    expect(idle).not.toContain('role="alert"');
  });

  it('keeps 320px wrapping, touch targets and focus-visible styles for shared workflow controls', () => {
    for (const css of [surfacesCss, homeCss]) {
      expect(css).toContain('overflow-wrap: anywhere');
      expect(css).toContain('min-block-size: 2.75rem');
    }
    expect(surfacesCss).toContain('.policy-workflow');
    expect(surfacesCss).toContain('.policy-workflow-summary > div');
    expect(surfacesCss).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(surfacesCss).toContain('grid-template-columns: minmax(5rem, 8rem) minmax(0, 1fr)');
    expect(surfacesCss).toContain('inline-size: 100%');
    expect(surfacesCss).toContain('max-inline-size: 100%');
    expect(surfacesCss).toContain('min-inline-size: 0');
    expect(surfacesCss).toContain('min-inline-size: 2.75rem');
    expect(surfacesCss).toContain('@media (width <= 22rem)');
    expect(surfacesCss).toContain('.policy-workflow-button:focus-visible');
    expect(surfacesCss).toContain('.policy-workflow-field :is(select, input, textarea):focus-visible');
    expect(homeCss).toContain('@media (width <= 22rem)');
    expect(homeCss).toContain('.workspace-home-inbox .policy-workflow');
    expect(homeCss).toContain('.workspace-home-inbox .policy-workflow-form');
    expect(surfacesCss).toContain('flex-wrap: wrap');
  });
});
