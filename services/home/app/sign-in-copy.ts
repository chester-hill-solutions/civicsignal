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
export type SignInSurface = 'workspace' | 'staff' | 'generic';

export interface SignInCopyInput {
  french: boolean;
  surface: SignInSurface;
  passwordAuth: boolean;
  staffDomain?: string | null;
  /** Safe post-login target, used only to describe the next step in static copy. */
  continueTo?: string | null;
}

/**
 * The audience a sign-in or access-denied target belongs to, from its path.
 * Workspace paths and the procurement gate are member surfaces; /admin is the
 * staff surface. Everything else is a general CivicSignal sign-in.
 */
export function signInSurface(target: string | null | undefined): SignInSurface {
  const path = target?.trim() ?? '';
  if (/^\/(?:workspaces|procurement|accept-invite|reset-password)(?:[/?]|$)/u.test(path)) return 'workspace';
  if (/^\/admin(?:[/?]|$)/u.test(path)) return 'staff';
  return 'generic';
}

export interface SignInCopy {
  metaTitle: string;
  heading: string;
  lead: string;
  googleCta: string;
  continueNotice: string | null;
  passwordHeading: string | null;
  passwordLead: string | null;
  passwordCta: string | null;
  emailLabel: string;
  passwordLabel: string;
  participantPending: string | null;
  declineCta: string;
  error: string;
  forgotPassword: string | null;
  rateLimited: (minutes: number) => string;
}

function heading(french: boolean, surface: SignInSurface): string {
  if (surface === 'workspace') return french ? 'Connexion à votre espace' : 'Workspace sign-in';
  if (surface === 'staff') return french ? 'Connexion du personnel' : 'Staff sign-in';
  return french ? 'Connexion' : 'Sign in';
}

function metaTitle(french: boolean, surface: SignInSurface): string {
  if (surface === 'workspace') return french ? 'Connexion à votre espace · CivicSignal' : 'Workspace sign-in · CivicSignal';
  return french ? 'Connexion · CivicSignal' : 'Sign in · CivicSignal';
}

function lead(french: boolean, surface: SignInSurface, domain: string | null): string {
  if (surface === 'workspace') {
    return french ? 'Connectez-vous avec le compte utilisé par votre espace.'
      : 'Sign in with the account your workspace uses.';
  }
  if (surface === 'staff') {
    if (french) {
      return domain ? `Le personnel de CivicSignal se connecte avec son compte Google Workspace @${domain}.`
        : 'Le personnel de CivicSignal se connecte avec son compte Google Workspace.';
    }
    return domain ? `CivicSignal staff sign in with their @${domain} Google Workspace account.`
      : 'CivicSignal staff sign in with their Google Workspace account.';
  }
  return french ? 'Connectez-vous à CivicSignal pour continuer.' : 'Sign in to CivicSignal to continue.';
}

function continueNotice(french: boolean, continueTo: string | null | undefined): string | null {
  const path = continueTo?.trim() ?? '';
  if (/^\/accept-invite(?:[/?]|$)/u.test(path)) {
    return french ? 'Après la connexion, vous reviendrez à votre invitation à un espace.'
      : 'After signing in, you’ll return to your workspace invitation.';
  }
  if (/^\/procurement(?:[/?]|$)/u.test(path)) {
    return french ? 'Après la connexion, vous reviendrez à votre demande de veille.'
      : 'After signing in, you’ll return to your watch request.';
  }
  return null;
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

export function signInCopy({ french, surface, passwordAuth, staffDomain, continueTo }: SignInCopyInput): SignInCopy {
  const domain = staffDomain?.trim().toLowerCase() || null;
  return {
    metaTitle: metaTitle(french, surface),
    heading: heading(french, surface),
    lead: lead(french, surface, domain),
    googleCta: french ? 'Continuer avec Google' : 'Continue with Google',
    continueNotice: continueNotice(french, continueTo),
    passwordHeading: passwordAuth ? (french ? 'Compte d’aperçu' : 'Preview account') : null,
    passwordLead: passwordAuth ? passwordLead(french) : null,
    passwordCta: passwordAuth ? (french ? 'Se connecter avec l’e-mail' : 'Sign in with email') : null,
    emailLabel: french ? 'E-mail' : 'Email',
    passwordLabel: french ? 'Mot de passe' : 'Password',
    participantPending: participantPending(french, passwordAuth),
    declineCta: french ? 'Pas maintenant' : 'Not now',
    error: french ? 'Connexion refusée. Vérifiez votre compte et réessayez.'
      : 'Sign-in was declined. Check your account and try again.',
    forgotPassword: passwordAuth ? (french ? 'Mot de passe oublié ?' : 'Forgot password?') : null,
    rateLimited: minutes => french
      ? `Trop de tentatives. Réessayez dans ${minutes} minutes.`
      : `Too many attempts. Try again in ${minutes} minutes.`,
  };
}
