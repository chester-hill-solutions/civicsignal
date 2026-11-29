const PACKAGE_MANAGER_ERROR = 'package.json must declare packageManager as bun@<version>.';

export function pinnedBunVersion(packageJson: unknown): string {
  if (packageJson === null || typeof packageJson !== 'object' || Array.isArray(packageJson)) {
    throw new Error(PACKAGE_MANAGER_ERROR);
  }

  const packageManager = (packageJson as Record<string, unknown>)['packageManager'];
  if (typeof packageManager !== 'string') {
    throw new Error(PACKAGE_MANAGER_ERROR);
  }

  const match = /^bun@(\d+\.\d+\.\d+)$/.exec(packageManager);
  if (!match?.[1]) {
    throw new Error(PACKAGE_MANAGER_ERROR);
  }

  return match[1];
}

export function assertBunVersion(actual: string, expected: string, allowUnpinned = false): void {
  if (actual === expected) return;

  if (allowUnpinned) {
    process.stderr.write(
      `Warning: Bun ${actual} does not match pinned Bun ${expected}; CIVICSIGNAL_ALLOW_UNPINNED_BUN=1 is enabled for local exploration.\n`,
    );
    return;
  }

  throw new Error(
    `Bun version mismatch: running ${actual}, but package.json pins ${expected}. Set CIVICSIGNAL_ALLOW_UNPINNED_BUN=1 for local exploration.`,
  );
}
