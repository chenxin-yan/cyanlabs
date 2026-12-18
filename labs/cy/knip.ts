// Node loads these test helpers by path, and the Cy shell supplies the binaries.
export default {
  'labs/cy/apps/cli': { entry: ['test/runtime/disk.ts'], ignoreBinaries: ['psql'] },
  'labs/cy/packages/core': { entry: ['test/runtime/slow-host.ts'] },
  'labs/cy/apps/api': { ignoreBinaries: ['pg_dump', 'psql', 'restic'] },
  'labs/cy/packages/testing': { ignoreBinaries: ['restic'] },
};
