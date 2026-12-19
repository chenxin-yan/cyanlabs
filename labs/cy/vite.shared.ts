export const packageTests = { include: ['test/{unit,runtime}/**/*.test.ts'], testTimeout: 20_000 };

export const testTask = { command: 'vp test run', cache: false };

const privateImports = ['@cy/api', '@cy/cli', '@cy/db', '@cy/testing'].flatMap(name => [name, `${name}/*`]);
export const importRestrictions = [
  { files: ['labs/cy/apps/api/src/**'], patterns: privateImports },
  { files: ['labs/cy/apps/cli/src/**', 'labs/cy/packages/*/src/**'], patterns: [...privateImports, '@cy/*/server'] },
];
