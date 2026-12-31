// Jest runs the plain .test.ts files. Two kinds of test belong to other runners:
// - *.test.tsx mount components and hooks and run with `bun test`: they use
//   top-level await and ESM-only wagmi, which Jest's CommonJS runtime refuses.
// - the files listed below import vitest (`yarn test:factory`, `yarn test:vault`).
//
// ts-jest only transpiles here; `yarn build` and `tsc --noEmit` do the type check.
// Keep babel-jest out: it pulled a broken lru-cache into the runner.
module.exports = {
  testMatch: ['<rootDir>/src/**/*.test.ts'],
  testPathIgnorePatterns: [
    '<rootDir>/src/components/(landing|vault)/',
    '<rootDir>/src/utils/(accountSync|factoryDeploy|factoryLookup)\\.test\\.ts$'
  ],
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        diagnostics: false,
        // tsconfig.json is written for Next: TypeScript 6 wants an explicit
        // rootDir before it emits (TS5011), and Jest needs CommonJS.
        tsconfig: { rootDir: '.', module: 'commonjs' }
      }
    ]
  },
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    '^@mymultisig/protocol$': '<rootDir>/packages/sdk/src/protocol/index.ts'
  }
}
