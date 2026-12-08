import { describe, expect, it } from 'vitest';
import { signInCopy, signInSurface } from '../services/home/app/sign-in-copy';

describe('sign-in surface classifier', () => {
  it.each([
    '/workspaces',
    '/workspaces/team-a',
    '/workspaces/team-a/files/setup?draft=6f1c9d0e-2b3a-4c5d-8e9f-0a1b2c3d4e5f&lang=fr',
    '/procurement',
    '/procurement?intent=watch&returnTo=%2Fen%2Frecord%2Fpchain%253Aw0107-275641%23watch',
  ])('treats %s as a workspace-member surface', target => {
    expect(signInSurface(target)).toBe('workspace');
  });

  it.each(['/admin', '/admin/pipelines', '/admin?pipeline=FIN-07'])('treats %s as the staff surface', target => {
    expect(signInSurface(target)).toBe('staff');
  });

  it.each(['/', '/sign-in', '/en/record/pchain%3Aw0107-275641', '/docs', '', null, undefined, '  '])(
    'treats %s as a generic surface', target => {
      expect(signInSurface(target)).toBe('generic');
    });

  it.each(['/accept-invite?token=abc', '/reset-password?token=abc'])('treats the member auth page %s as a workspace surface', target => {
    expect(signInSurface(target)).toBe('workspace');
  });

  it('does not match a workspace-looking prefix inside another segment', () => {
    expect(signInSurface('/workspaces-archive')).toBe('generic');
    expect(signInSurface('/administration')).toBe('generic');
  });
});

describe('sign-in copy', () => {
  it('names Google Workspace and the staff domain for staff', () => {
    const copy = signInCopy({ french: false, surface: 'staff', passwordAuth: false, staffDomain: 'chsolutions.ca' });
    expect(copy.heading).toBe('Staff sign-in');
    expect(copy.lead).toContain('@chsolutions.ca');
    expect(copy.lead).toContain('Google Workspace');
  });

  it.each(['/workspaces/team-a', '/procurement?intent=watch'])('never calls %s staff sign-in', target => {
    for (const french of [false, true]) {
      const copy = signInCopy({ french, surface: signInSurface(target), passwordAuth: false });
      expect(copy.heading).not.toMatch(/staff|personnel/iu);
      expect(copy.heading).toBe(french ? 'Connexion à votre espace' : 'Workspace sign-in');
    }
  });

  it('keeps /admin on the staff surface', () => {
    const copy = signInCopy({ french: true, surface: signInSurface('/admin/pipelines'), passwordAuth: false });
    expect(copy.heading).toBe('Connexion du personnel');
  });

  it('uses neutral copy when no target is known', () => {
    const copy = signInCopy({ french: false, surface: signInSurface(null), passwordAuth: false });
    expect(copy.heading).toBe('Sign in');
    expect(copy.lead).not.toContain('staff');
  });

  it('states that external participants cannot sign in when password auth is off', () => {
    const copy = signInCopy({ french: false, surface: 'workspace', passwordAuth: false });
    expect(copy.passwordLead).toBeNull();
    expect(copy.passwordCta).toBeNull();
    expect(copy.participantPending).toMatch(/not available/u);
  });

  it('offers the operator-issued email and password when password auth is on', () => {
    const copy = signInCopy({ french: false, surface: 'workspace', passwordAuth: true });
    expect(copy.passwordLead).toContain('preview account');
    expect(copy.passwordCta).toBe('Sign in with email');
    expect(copy.participantPending).toBeNull();
  });

  it('offers a forgot-password link only when password auth is on', () => {
    expect(signInCopy({ french: false, surface: 'workspace', passwordAuth: false }).forgotPassword).toBeNull();
    expect(signInCopy({ french: false, surface: 'workspace', passwordAuth: true }).forgotPassword).toBe('Forgot password?');
    expect(signInCopy({ french: true, surface: 'workspace', passwordAuth: true }).forgotPassword).toBe('Mot de passe oublié ?');
  });

  it('localizes the rate-limit message', () => {
    expect(signInCopy({ french: false, surface: 'workspace', passwordAuth: true }).rateLimited(3)).toContain('3 minutes');
    expect(signInCopy({ french: true, surface: 'workspace', passwordAuth: true }).rateLimited(3)).toContain('3 minutes');
  });

  it('keeps the staff copy honest in French', () => {
    const copy = signInCopy({ french: true, surface: 'staff', passwordAuth: false, staffDomain: 'chsolutions.ca' });
    expect(copy.heading).toBe('Connexion du personnel');
    expect(copy.lead).toContain('@chsolutions.ca');
    expect(copy.lead).toContain('Google Workspace');
    expect(copy.participantPending).toMatch(/pas encore disponible/u);
  });
});
