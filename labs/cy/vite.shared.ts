export const packageTests = { include: ['test/{unit,runtime}/**/*.test.ts'], testTimeout: 20_000 };

export const testTask = { command: 'vp test run', cache: false };
