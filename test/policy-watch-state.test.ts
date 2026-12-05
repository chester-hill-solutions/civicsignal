import { describe, expect, it } from 'vitest';
import { derivePolicyWatchStates, hasPendingWatchAcknowledgement, isWatching } from '../src/web/policy-watch-state';
import type { PolicySetupDraft } from '../src/web/policy-setup';

const draft: PolicySetupDraft = {
  title: 'Privacy', question: 'What limits apply?',
  termEn: 'personal information', termFr: 'renseignements personnels',
  exclusionsEn: [], exclusionsFr: [],
};
const lane = (language: 'en' | 'fr', term = draft[language === 'en' ? 'termEn' : 'termFr']) =>
  ({ language, term, version: `version-${language}` });

describe('policy watch state', () => {
  it('treats a confirmed lane as watching', () => {
    const states = derivePolicyWatchStates(draft, ['en', 'fr'], [lane('en'), lane('fr')]);
    expect(states.map(state => state.kind)).toEqual(['watching', 'watching']);
    expect(states.every(state => isWatching(state))).toBe(true);
    expect(states.every(state => state.lanePresent)).toBe(true);
  });

  it('keeps a term saved without a lane as saved-not-watching', () => {
    const states = derivePolicyWatchStates(draft, [], []);
    expect(states.map(state => state.kind)).toEqual(['saved-not-watching', 'saved-not-watching']);
    expect(states.every(state => !isWatching(state))).toBe(true);
  });

  it('marks an excluded term without a lane as not watching', () => {
    const excluded = { ...draft, exclusionsEn: ['medical device'] };
    const [english, french] = derivePolicyWatchStates(excluded, [], []);
    expect(english).toMatchObject({ kind: 'not-watching-exclusions', lanePresent: false, acknowledgementRequired: false });
    expect(english.exclusions).toEqual(['medical device']);
    expect(french.kind).toBe('saved-not-watching');
  });

  it('reconciles a confirmed lane whose term now carries exclusions', () => {
    const excluded = { ...draft, exclusionsEn: ['medical device'] };
    const [english] = derivePolicyWatchStates(excluded, ['en'], [lane('en')]);
    expect(english).toMatchObject({
      kind: 'watching-with-exclusions', lanePresent: true, laneVersion: 'version-en', acknowledgementRequired: true,
    });
    expect(isWatching(english)).toBe(true);
    expect(hasPendingWatchAcknowledgement([english])).toBe(true);
  });

  it('keeps an excluded lane that setup never confirmed as not watching', () => {
    const excluded = { ...draft, exclusionsEn: ['medical device'] };
    const [english] = derivePolicyWatchStates(excluded, [], [lane('en')]);
    expect(english).toMatchObject({ kind: 'not-watching-exclusions', lanePresent: true, acknowledgementRequired: false });
    expect(isWatching(english)).toBe(false);
  });

  it('treats a confirmed locale as watching even if its lane is absent', () => {
    const [english] = derivePolicyWatchStates(draft, ['en'], []);
    expect(english).toMatchObject({ kind: 'watching', createdBySetup: true, lanePresent: false });
  });

  it('omits a language with no saved term', () => {
    const states = derivePolicyWatchStates({ ...draft, termFr: '' }, ['en'], [lane('en')]);
    expect(states.map(state => state.language)).toEqual(['en']);
  });

  it('does not require acknowledgement without a reconciled lane', () => {
    expect(hasPendingWatchAcknowledgement(derivePolicyWatchStates({ ...draft, exclusionsFr: ['santé'] }, [], []))).toBe(false);
  });
});
