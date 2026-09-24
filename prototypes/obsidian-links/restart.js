(async()=>{
  if(app.vault.adapter.getBasePath()!=='/tmp/os-obsidian-link-probe/vault')throw Error('Wrong vault');
  await app.plugins.loadManifests();await app.plugins.setEnable(true);await app.plugins.enablePlugin('probe-api');
  const paths=['Closed/Source.md','ExternalMoved/Source.md'];
  return {version:probeAPI.apiVersion,config:app.vault.config,
    sources:Object.fromEntries(await Promise.all(paths.map(async p=>[p,await app.vault.read(app.vault.getAbstractFileByPath(p))]))),
    unresolved:Object.fromEntries(paths.map(p=>[p,app.metadataCache.unresolvedLinks[p]])),
    ties:['Tie','Draw'].map(target=>({target,path:app.metadataCache.getFirstLinkpathDest(target,'RootSource.md')?.path})),
    files:app.vault.getFiles().map(f=>f.path).sort()};
})()
