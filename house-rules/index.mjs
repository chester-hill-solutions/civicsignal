export const policy = {
  id: 'callcaster-lint@1',
  rules: {
    complexity: ['warn', { max: 20 }],
    'max-depth': ['warn', { max: 4 }],
    'max-params': ['warn', { max: 5 }],
    'max-lines-per-function': ['warn', { max: 200, skipBlankLines: true, skipComments: true }],
    'no-console': 'warn',
    'no-return-await': 'warn',
    // Citation keys have one owner: src/web/brief-citation.ts. Importing the
    // key helpers from the assembled-brief module again is a lint regression.
    'no-restricted-imports': ['warn', { patterns: [{
      group: ['**/policy-brief'],
      importNames: ['briefSourceKey', 'briefCheckKey', 'policyBriefSourceKey', 'policyBriefCheckKey'],
      message: 'Citation key helpers are defined only in src/web/brief-citation.ts.',
    }] }],
    '@typescript-eslint/no-non-null-assertion': 'warn',
    'shadcn/no-restyle': ['warn', { allow: ['layout'] }],
    'shadcn/no-raw-colors': 'warn',
    'shadcn/no-arbitrary-values': 'warn',
    'shadcn/no-inline-styles': 'warn',
    'shadcn/no-unknown-classes': 'warn',
    'shadcn/require-static-classes': 'warn',
  },
};

export default { policy };
