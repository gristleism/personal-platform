// Shared flat ESLint config for apps/api, apps/worker and packages/shared.
// Each package has a tiny eslint.config.mjs: `export default base(import.meta.dirname)`.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default function base(tsconfigRootDir, { defaultProject = [] } = {}) {
  return tseslint.config(
    {
      ignores: [
        '**/node_modules/**',
        '**/dist/**',
        '**/.wrangler/**',
        '**/worker-configuration.d.ts',
      ],
    },
    js.configs.recommended,
    ...tseslint.configs.recommendedTypeChecked,
    {
      files: ['**/*.ts'],
      languageOptions: {
        parserOptions: {
          projectService: { allowDefaultProject: defaultProject },
          tsconfigRootDir,
        },
      },
      rules: {
        'no-console': 'off',
        '@typescript-eslint/no-floating-promises': 'error',
        '@typescript-eslint/no-misused-promises': 'error',
        '@typescript-eslint/no-unused-vars': [
          'warn',
          { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
        ],
        // Kept modest: these fire constantly on JSON/D1 boundaries without finding bugs.
        '@typescript-eslint/no-unsafe-assignment': 'off',
        '@typescript-eslint/no-unsafe-member-access': 'off',
        '@typescript-eslint/no-unsafe-call': 'off',
        '@typescript-eslint/no-unsafe-argument': 'off',
        '@typescript-eslint/no-unsafe-return': 'off',
        '@typescript-eslint/restrict-template-expressions': 'off',
        '@typescript-eslint/require-await': 'off',
        '@typescript-eslint/unbound-method': 'off',
        // Style-only rules stay off: many threads write here and lint must only stop real bugs.
        '@typescript-eslint/no-unnecessary-type-assertion': 'off',
        '@typescript-eslint/no-base-to-string': 'off',
        '@typescript-eslint/no-redundant-type-constituents': 'off',
      },
    },
    {
      // Tests cast `res.json()` results to the expected shape; that is the intended style there.
      files: ['**/test/**/*.ts'],
      rules: { '@typescript-eslint/no-unnecessary-type-assertion': 'off' },
    },
    {
      files: ['**/*.{js,mjs,cjs}'],
      ...tseslint.configs.disableTypeChecked,
      languageOptions: { globals: globals.node },
    },
  );
}
