import tsPlugin from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import { plugin as shadcn } from '@shadcn/lint';
import { policy } from './house-rules/index.mjs';

export default [
  { ignores: ['vendor/**', 'data/corpus/**', '**/dist/**', '**/build/**', '**/coverage/**', '**/.agents/**', '**/.codex/**', '**/.opencode/**', '**/.wrangler/**', '**/.cloudflare/**'] },
  {
    files: ['**/*.{js,mjs,cjs,jsx,ts,tsx}'],
    languageOptions: { ecmaVersion: 'latest', parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { shadcn },
    rules: Object.fromEntries(Object.entries(policy.rules).filter(([name]) => !name.startsWith('@typescript-eslint/'))),
  },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { parser: tsParser },
    plugins: { '@typescript-eslint': tsPlugin },
    rules: { '@typescript-eslint/no-non-null-assertion': policy.rules['@typescript-eslint/no-non-null-assertion'] },
  },
  { files: ['test/**', 'scripts/**', 'services/**'], rules: { 'no-console': 'off' } },
  { files: ['test/**'], rules: { 'max-lines-per-function': 'off' } },
  // Procurement's chain builder is one measured domain pipeline; the test fixtures and local
  // slice intentionally use known-shape records. Keep the exemptions narrow and documented.
  { files: ['src/procurement/chain.ts'], rules: { complexity: 'off', 'max-lines-per-function': 'off', 'max-params': 'off' } },
  { files: ['src/procurement/store.ts'], rules: { complexity: 'off' } },
  { files: ['src/procurement/record-view.ts'],
    rules: { complexity: 'off', 'max-lines-per-function': 'off', '@typescript-eslint/no-non-null-assertion': 'off' } },
  { files: ['test/procurement-*.test.ts', 'test/licensing.test.ts', 'scripts/build-procurement-dnd-slice.ts'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' } },
  // The procurement visual layer is plain CSS in procurement.css, not Tailwind
  // utilities. Teach the unknown-class rule the proc-* namespace instead of
  // rewriting the designer's classes. The two reset properties are intentional.
  { files: ['services/home/app/procurement-chain.tsx', 'services/home/app/workspace-procurement.tsx'],
    rules: {
      'shadcn/no-unknown-classes': ['warn', { allow: ['proc-*', 'is-*', 'visually-hidden'] }],
      'shadcn/no-inline-styles': ['warn', { allow: ['borderTop', 'paddingTop'] }],
      complexity: 'off', 'max-lines-per-function': 'off',
    } },
  // The materialiser is one linear archive-to-store pass with explicit count
  // assertions; splitting it would hide the order the evidence is written in.
  { files: ['scripts/materialize-procurement.ts'],
    rules: { complexity: 'off', 'max-depth': 'off', '@typescript-eslint/no-non-null-assertion': 'off' } },
  // Verification harnesses are linear evidence scripts: one comparison pass, one
  // output. Split only at a measured seam, as with the slice.
  { files: ['scripts/verify-procurement-*.ts'],
    rules: { complexity: 'off', 'max-lines-per-function': 'off', 'max-params': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off' } },
];
