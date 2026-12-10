import { describe, expect, it } from 'vitest';
import { isPublicApiPath, SITTING_ANSWER_PREFIX } from '../services/home/api-surface';

describe('Home API surface: ParlVu sitting answer', () => {
  it('forwards the sitting-answer path family to the API binding', () => {
    expect(SITTING_ANSWER_PREFIX).toBe('/api/parlvu/sitting/');
    for (const path of [
      '/api/parlvu/sitting/yesterday',
      '/api/parlvu/sitting/today',
      '/api/parlvu/sitting/2026-12-08',
    ]) expect(isPublicApiPath(path)).toBe(true);
  });

  it('still forwards the live route and never forwards Home session auth', () => {
    expect(isPublicApiPath('/api/parlvu/live')).toBe(true);
    expect(isPublicApiPath('/api/auth/sign-in')).toBe(false);
    expect(isPublicApiPath('/api/auth/sign-out')).toBe(false);
  });
});
