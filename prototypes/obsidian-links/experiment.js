(async () => {
  if (app.vault.adapter.getBasePath() !== '/tmp/os-obsidian-link-probe/vault') throw Error('Not the disposable vault');
  const out = [];
  window.probeResults = out;
  const wait = () => new Promise(r => setTimeout(r, 1200));
  const file = path => app.vault.getAbstractFileByPath(path);
  const put = async (path, text) => {
    const parts = path.split('/'); parts.pop(); let dir = '';
    for (const part of parts) { dir = dir ? `${dir}/${part}` : part; if (!file(dir)) await app.vault.createFolder(dir); }
    await app.vault.create(path, text);
  };
  const look = (targets, sources) => sources.flatMap(source => targets.map(target => ({source,target,path:app.metadataCache.getFirstLinkpathDest(target,source)?.path ?? null})));
  const generated = (paths, source='A/Source.md') => paths.map(path=>({path,source,link:app.fileManager.generateMarkdownLink(file(path),source)}));
  const text = async paths => Object.fromEntries(await Promise.all(paths.map(async path=>[path,file(path)?await app.vault.read(file(path)):null])));
  const parsed = path => (app.metadataCache.getCache(path)?.links ?? []).map(link => {
    const {path:target,subpath} = probeAPI.parseLinktext(link.link);
    const dest = app.metadataCache.getFirstLinkpathDest(target,path);
    const fragment = dest && subpath ? probeAPI.resolveSubpath(app.metadataCache.getFileCache(dest),subpath) : null;
    return {original:link.original,parsed:link.link,path:dest?.path??null,fragment:fragment?{type:fragment.type,line:fragment.start.line}:null};
  });
  out.push({stage:'parsed-baseline',links:parsed('A/Source.md')});
  out.push({stage:'unique-before',lookups:look(['Unique'],['A/Source.md','B/Source.md','RootSource.md']),generated:generated(['A/Unique.md'])});
  await put('B/Unique.md','# Duplicate unique\n'); await wait();
  out.push({stage:'unique-after',lookups:look(['Unique'],['A/Source.md','B/Source.md','RootSource.md']),generated:generated(['A/Unique.md','B/Unique.md']),source:await text(['A/Source.md'])});
  for (const [path,content] of Object.entries({
    'Deep/One/Leaf.md':'# One\n','Deep/Two/Leaf.md':'# Two\n',
    'A/Sub/Target.md':'# Nearest\n','Target.md':'# Root target\n',
    'B/mixedcase.md':'# Distinct case-fold match\n',
    'Unicode/Cafe\u0301.md':'# NFD filename\n',
    'Zeta/Tie.md':'# First inserted\n','Beta/Tie.md':'# Second inserted\n',
    'Reverse/Beta/Draw.md':'# First inserted\n','Reverse/Zeta/Draw.md':'# Second inserted\n'
  })) await put(path,content);
  await wait();
  out.push({stage:'path-matrix',lookups:look(['Target','./Target','../Target','../../Target','A/Target','/A/Target','Sub/Target','One/Leaf','Deep/One/Leaf','Leaf','MixedCase','mixedcase','MIXEDCASE','A/MIXEDCASE','Café','Cafe\u0301','Unicode/Café','Unicode/Cafe\u0301','Tie','Draw'],['A/Source.md','A/Sub/Source.md','B/Source.md','RootSource.md']),generated:generated(['Deep/One/Leaf.md','Deep/Two/Leaf.md','A/MixedCase.md','B/mixedcase.md'])});
  for (const newLinkFormat of ['shortest','relative','absolute']) {
    app.vault.setConfig('newLinkFormat',newLinkFormat);
    for (const useMarkdownLinks of [false,true]) {
      app.vault.setConfig('useMarkdownLinks',useMarkdownLinks);
      out.push({stage:'generation',newLinkFormat,useMarkdownLinks,generated:generated(['A/Unique.md','Deep/One/Leaf.md','A/Space Note.md','Assets/image.svg']),alias:app.fileManager.generateMarkdownLink(file('A/Unique.md'),'A/Source.md','#Unique','AliasOnly')});
    }
  }
  app.vault.setConfig('newLinkFormat','shortest');app.vault.setConfig('useMarkdownLinks',false);
  for (const link of ['A/Target#Hello, World!','A/Target#hello-world','A/Target#Parent#Child','A/Target#^block-id','#Local','#^local','A/Target#Missing','Cafe\u0301']) {
    await app.workspace.openLinkText(link,'A/Source.md');
    out.push({stage:'navigation',link,path:app.workspace.getActiveFile()?.path,state:app.workspace.getLeaf().getViewState()});
  }
  out.push({stage:'prospective-before',exists:!!file('Topics/Future Topic.md'),unresolved:app.metadataCache.unresolvedLinks['A/Source.md']});
  await app.workspace.openLinkText('Topics/Future Topic','A/Source.md');await wait();
  out.push({stage:'prospective-created-by-open',path:app.workspace.getActiveFile()?.path,exists:!!file('Topics/Future Topic.md'),links:parsed('A/Source.md'),unresolved:app.metadataCache.unresolvedLinks['A/Source.md']});
  await app.workspace.openLinkText('Plain Future','A/Source.md');await wait();
  out.push({stage:'unqualified-create-root',path:app.workspace.getActiveFile()?.path});
  app.vault.setConfig('newFileLocation','current');
  await app.workspace.openLinkText('Local Future','A/Source.md');await wait();
  out.push({stage:'unqualified-create-current',path:app.workspace.getActiveFile()?.path});
  app.vault.setConfig('newFileLocation','root');
  const move = async (from,to,paths) => {
    const before = await text(paths);
    await app.fileManager.renameFile(file(from),to);await wait();
    out.push({stage:'managed-move',from,to,before,after:await text(paths.map(p=>p===from?to:p.startsWith(from+'/')?to+p.slice(from.length):p))});
  };
  await move('Moves/Target.md','Moves/Renamed.md',['Moves/Source.md','Moves/Sub/Inside.md']);
  await move('Moves/Source.md','A/MovedSource.md',['Moves/Source.md']);
  await move('Moves','MovedFolder',['A/MovedSource.md','Moves/Sub/Inside.md']);
  await move('Assets/image.svg','Assets/renamed.svg',['A/MovedSource.md']);
  await move('Assets/file.xyz','Assets/renamed.xyz',['A/MovedSource.md']);
  await move('MovedFolder/Renamed.md','MovedFolder/renamed.md',['A/MovedSource.md','MovedFolder/Sub/Inside.md']);
  const fs = require('node:fs/promises');
  const before = await text(['External/Source.md']);
  await fs.rename('/tmp/os-obsidian-link-probe/vault/External/Target.md','/tmp/os-obsidian-link-probe/vault/External/Renamed.md');await wait();
  out.push({stage:'external-open',before,after:await text(['External/Source.md']),oldExists:!!file('External/Target.md'),newExists:!!file('External/Renamed.md'),unresolved:app.metadataCache.unresolvedLinks['External/Source.md']});
  return out;
})()
