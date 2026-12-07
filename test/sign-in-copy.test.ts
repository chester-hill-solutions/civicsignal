import { describe, expect, it } from 'vitest';
import { signInCopy } from '../services/home/app/sign-in-copy';

describe('sign-in copy', () => {
  it('names Google Workspace and the staff domain for staff', () => {
    const copy = signInCopy({ french: false, workspace: false, passwordAuth: false, staffDomain: 'chsolutions.ca' });
    expect(copy.heading).toBe('Staff sign-in');
    expect(copy.lead).toContain('@chsolutions.ca');
    expect(copy.lead).toContain('Google Workspace');
  });

  it('states that external participants cannot sign in when password auth is off', () => {
    const copy = signInCopy({ french: false, workspace: true, passwordAuth: false });
    expect(copy.passwordLead).toBeNull();
    expect(copy.passwordCta).toBeNull();
    expect(copy.participantPending).toMatch(/not available/u);
  });

  it('offers the operator-issued email and password when password auth is on', () => {
    const copy = signInCopy({ french: false, workspace: true, passwordAuth: true });
    expect(copy.passwordLead).toContain('preview account');
    expect(copy.passwordCta).toBe('Sign in with email');
    expect(copy.participantPending).toBeNull();
  });

  it('keeps the staff copy honest in French', () => {
    const copy = signInCopy({ french: true, workspace: false, passwordAuth: false, staffDomain: 'chsolutions.ca' });
    expect(copy.heading).toBe('Connexion du personnel');
    expect(copy.lead).toContain('@chsolutions.ca');
    expect(copy.lead).toContain('Google Workspace');
    expect(copy.participantPending).toMatch(/pas encore disponible/u);
  });
});
