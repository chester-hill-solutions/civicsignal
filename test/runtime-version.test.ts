import { describe, expect, it, vi } from 'vitest';
import { assertBunVersion, pinnedBunVersion } from '../scripts/lib/runtime-version';

describe('runtime version pin', () => {
  it('reads the pinned Bun version from packageManager', () => {
    expect(pinnedBunVersion({ packageManager: 'bun@1.3.5' })).toBe('1.3.5');
  });

  it.each([
    {},
    { packageManager: 'npm@10.0.0' },
    { packageManager: 'bun@' },
    { packageManager: 'bun@latest' },
    { packageManager: 'bun@1.3' },
    { packageManager: 1.3 },
  ])('rejects a missing or malformed packageManager descriptor', packageJson => {
    expect(() => pinnedBunVersion(packageJson)).toThrow('packageManager');
  });

  it('accepts a matching Bun version', () => {
    expect(() => assertBunVersion('1.3.5', '1.3.5')).not.toThrow();
  });

  it('reports both versions when Bun does not match the pin', () => {
    expect(() => assertBunVersion('1.4.4', '1.3.5')).toThrow(/1\.4\.4.*1\.3\.5/);
  });

  it('warns when a mismatch is allowed for local exploration', () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      expect(() => assertBunVersion('1.4.4', '1.3.5', true)).not.toThrow();
      expect(write).toHaveBeenCalledWith(expect.stringContaining('Warning: Bun 1.4.4'));
    } finally {
      write.mockRestore();
    }
  });
});
