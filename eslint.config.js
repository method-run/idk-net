import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    languageOptions: {
      parserOptions: {
        project: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/no-explicit-any': 'warn',
      'padding-line-between-statements': [
        'error',
        // Blank line before block statements
        { blankLine: 'always', prev: '*', next: ['if', 'try', 'for', 'while', 'switch'] },
        // Blank line after block statements
        { blankLine: 'always', prev: ['if', 'try', 'for', 'while', 'switch'], next: '*' },
        // No requirement between consecutive blocks (allows blank or not)
        { blankLine: 'any', prev: ['if', 'try', 'for', 'while', 'switch'], next: ['if', 'try', 'for', 'while', 'switch'] },
        // Blank lines between variable declarations are optional
        { blankLine: 'any', prev: ['const', 'let', 'var'], next: ['const', 'let', 'var'] },
      ],
    },
  },
  {
    ignores: ['dist/**', 'node_modules/**', '*.config.js'],
  }
);
