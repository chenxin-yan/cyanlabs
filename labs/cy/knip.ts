// Node loads these test helpers by path, and the Cy shell supplies the binaries.
export default {
  'labs/cy/apps/cli': { entry: ['test/fixtures/disk.ts'], ignoreBinaries: ['psql'] },
  'labs/cy/packages/core': { entry: ['test/fixtures/slow-host.ts'] },
  'labs/cy/apps/api': { ignoreBinaries: ['pg_dump', 'psql', 'restic'] },
  'labs/cy/packages/testing': { ignoreBinaries: ['restic'] },
};
