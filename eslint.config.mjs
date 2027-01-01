import tseslint from 'typescript-eslint';

// Mirrors the monorepo's eslint.config.mjs.
export default tseslint.config(
  {
    ignores: ['lib/**', 'vendor/**', 'node_modules/**', 'provjup/labextension/**'],
  },
  {
    files: ['**/*.ts'],
  },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    // analysis-core is a dev dependency for the analyzer gates only; it never ships.
    files: ['src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@provenance/analysis-core', '@provenance/analysis-core/*'],
              message: 'analysis-core is test-only and never enters the shipped extension.',
            },
          ],
        },
      ],
    },
  },
);
