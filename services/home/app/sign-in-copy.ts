/**
 * Sign-in copy for the home app.
 *
 * Two audiences share one page:
 * - CivicSignal staff, who sign in with Google Workspace at the staff domain.
 * - External preview participants, who can sign in with an operator-issued
 *   email and password only when APP_PASSWORD_AUTH is on. When it is off
 *   there is no external path on the deployment and the copy says so
 *   instead of implying one.
 */
export interface SignInCopyInput {
  french: boolean;
  workspace: boolean;
  passwordAuth: boolean;
  staffDomain?: string | null;
}

export interface SignInCopy {
  metaTitle: string;
  heading: string;
  lead: string;
  googleCta: string;
  passwordLead: string | null;
  passwordCta: string | null;
  emailLabel: string;
  passwordLabel: string;
  participantPending: string | null;
  declineCta: string;
  error: string;
}

function heading(french: boolean, workspace: boolean): string {
  if (workspace) return french ? 'Connexion à votre espace' : 'Workspace sign-in';
  return french ? 'Connexion du personnel' : 'Staff sign-in';
}

function metaTitle(french: boolean, workspace: boolean): string {
  if (workspace) return french ? 'Connexion à votre espace · CivicSignal' : 'Workspace sign-in · CivicSignal';
  return french ? 'Connexion · CivicSignal' : 'Sign in · CivicSignal';
}

function lead(french: boolean, workspace: boolean, domain: string | null): string {
  if (workspace) {
    return french ? 'Connectez-vous avec le compte utilisé par votre espace.'
      : 'Sign in with the account your workspace uses.';
  }
  if (french) {
    return domain ? `Le personnel de CivicSignal se connecte avec son compte Google Workspace @${domain}.`
      : 'Le personnel de CivicSignal se connecte avec son compte Google Workspace.';
  }
  return domain ? `CivicSignal staff sign in with their @${domain} Google Workspace account.`
    : 'CivicSignal staff sign in with their Google Workspace account.';
}

function passwordLead(french: boolean): string {
  return french
    ? 'Participants disposant d’un compte d’aperçu : connectez-vous avec l’e-mail et le mot de passe fournis par l’équipe CivicSignal.'
    : 'Participants with a preview account: sign in with the email and password issued by the CivicSignal team.';
}

function participantPending(french: boolean, passwordAuth: boolean): string | null {
  if (passwordAuth) return null;
  return french ? 'La connexion des participants externes n’est pas encore disponible sur ce déploiement.'
    : 'External participant sign-in is not available on this deployment yet.';
}

export function signInCopy({ french, workspace, passwordAuth, staffDomain }: SignInCopyInput): SignInCopy {
  const domain = staffDomain?.trim().toLowerCase() || null;
  return {
    metaTitle: metaTitle(french, workspace),
    heading: heading(french, workspace),
    lead: lead(french, workspace, domain),
    googleCta: french ? 'Continuer avec Google' : 'Continue with Google',
    passwordLead: passwordAuth ? passwordLead(french) : null,
    passwordCta: passwordAuth ? (french ? 'Se connecter avec l’e-mail' : 'Sign in with email') : null,
    emailLabel: french ? 'E-mail' : 'Email',
    passwordLabel: french ? 'Mot de passe' : 'Password',
    participantPending: participantPending(french, passwordAuth),
    declineCta: french ? 'Pas maintenant' : 'Not now',
    error: french ? 'Connexion refusée. Vérifiez votre compte et réessayez.'
      : 'Sign-in was declined. Check your account and try again.',
  };
}
