(() => {
  if (app.vault.adapter.getBasePath() !== '/tmp/os-obsidian-link-probe/vault') throw Error('Not the disposable vault');
  const cache = app.metadataCache;
  const sources = ['A/Source.md', 'A/Sub/Source.md', 'B/Source.md', 'RootSource.md'];
  const targets = ['Target','A/Target','/A/Target','./Target','../Target','Sub/../Target',
    'Unique','AliasOnly','Collision','MixedCase','mixedcase','A/mixedcase','a/MixedCase',
    'Café','Cafe\u0301','Space Note','Space%20Note','Assets/image.svg','image.svg','file.xyz','Future Topic','Topics/Future Topic'];
  const fragments = ['#Title','#Hello, World!','#hello, world!','#Hello World','#hello-world','#Hello,%20World!',
    '#Repeat','#Repeat-1','#Parent#Child','#Other#Child','#Child','#Missing','#^block-id','#^BLOCK-ID','#^missing','#Café','#Cafe\u0301'];
  const resolved = sources.flatMap(source => targets.map(target => ({source,target,path:cache.getFirstLinkpathDest(target,source)?.path ?? null})));
  const target = app.vault.getAbstractFileByPath('A/Target.md');
  const metadata = cache.getFileCache(target);
  if (!metadata?.headings || !cache.getCache('A/Source.md')?.links) throw Error('Metadata not ready');
  return {
    version:probeAPI.apiVersion,platform:process.platform,versions:process.versions,config:app.vault.config,
    files:app.vault.getFiles().map(f=>f.path).sort(),resolved,
    generated:sources.flatMap(source=>['A/Target.md','A/Unique.md','Assets/image.svg'].map(path=>({source,path,
      link:app.fileManager.generateMarkdownLink(app.vault.getAbstractFileByPath(path),source),
      alias:app.fileManager.generateMarkdownLink(app.vault.getAbstractFileByPath(path),source,'','AliasOnly')}))),
    fragments:fragments.map(fragment=>({fragment,result:probeAPI.resolveSubpath(metadata,fragment)})),
    targetMetadata:metadata,
    sourceMetadata:cache.getCache('A/Source.md'),
    unresolved:cache.unresolvedLinks,
    resolvedLinks:cache.resolvedLinks
  };
})()
