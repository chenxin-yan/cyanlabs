(async()=>{
  if(app.vault.adapter.getBasePath()!=='/tmp/os-obsidian-link-probe/vault')throw Error('Wrong vault');
  await app.plugins.loadManifests();await app.plugins.setEnable(true);await app.plugins.enablePlugin('probe-api');
  const samples=['Hello, World!','hello-world','A_B',"It's",'A—B','A&B','**Bold** and `code`','A  B','Café','Cafe\u0301'];
  const path='HeadingProbe.md';
  const body='# Parent\n\n## Child\n\n# Parent\n\n## Unique child\n\n# Elsewhere\n\n## Child\n';
  if(!app.vault.getAbstractFileByPath(path))await app.vault.create(path,body);
  await new Promise(r=>setTimeout(r,1200));
  const cache=app.metadataCache.getCache(path);
  return {version:probeAPI.apiVersion,body,normalization:samples.map(text=>({text,match:probeAPI.stripHeading(text),generated:probeAPI.stripHeadingForLink(text)})),
    chains:['#Parent#Child','#Parent#Unique child','#Elsewhere#Child','#Parent#Absent','#Parent##Child'].map(fragment=>({fragment,result:probeAPI.resolveSubpath(cache,fragment)}))};
})()
