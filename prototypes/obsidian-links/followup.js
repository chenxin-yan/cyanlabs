(async()=>{
  if(app.vault.adapter.getBasePath()!=='/tmp/os-obsidian-link-probe/vault')throw Error('Wrong vault');
  const out=[];window.followupResults=out;
  const wait=()=>new Promise(r=>setTimeout(r,1200));
  const file=p=>app.vault.getAbstractFileByPath(p);
  if(file('Café.md'))await app.vault.delete(file('Café.md'));
  for(const label of ['Target','./Target','Cafe\u0301','md:Space%20Note.md','md:Target.md']){
    const leaf=app.workspace.getLeaf();
    await leaf.setViewState({type:'markdown',state:{file:'A/Source.md',mode:'preview'}});await wait();
    let anchor=Array.from(leaf.view.containerEl.querySelectorAll('a.internal-link')).find(a=>a.textContent===label);
    if(!anchor){
      const scroller=leaf.view.containerEl.querySelector('.markdown-preview-view');
      scroller.scrollTop=scroller.scrollHeight;await wait();
      anchor=Array.from(leaf.view.containerEl.querySelectorAll('a.internal-link')).find(a=>a.textContent===label);
    }
    if(!anchor)throw Error('Anchor absent after scrolling: '+label);
    const markup=anchor.outerHTML;
    anchor.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));await wait();
    out.push({stage:'rendered-click',label,markup,path:app.workspace.getActiveFile()?.path,createdRootNfc:!!file('Café.md')});
  }
  // Distinguish an explicit source-relative link from a basename that changed meaning earlier.
  await app.vault.create('Moves2.md','[[./A/Unique]]\n[relative](./A/Unique.md)\n');await wait();
  const before=await app.vault.read(file('Moves2.md'));
  await app.fileManager.renameFile(file('Moves2.md'),'B/Moves2.md');await wait();
  out.push({stage:'source-relative-move',before,after:await app.vault.read(file('B/Moves2.md'))});
  await app.vault.create('FolderLinks.md','[[Deep/One/Leaf]]\n[relative](Deep/One/Leaf.md)\n');await wait();
  const beforeFolder=await app.vault.read(file('FolderLinks.md'));
  await app.fileManager.renameFile(file('Deep'),'Relocated');await wait();
  out.push({stage:'folder-target-move',before:beforeFolder,after:await app.vault.read(file('FolderLinks.md'))});
  app.vault.setConfig('alwaysUpdateLinks',false);
  window.pendingRename=app.fileManager.renameFile(file('Toggle/Target.md'),'Toggle/Renamed.md');
  await wait();
  out.push({stage:'automatic-updates-disabled',dialog:document.querySelector('.modal')?.innerText,buttons:Array.from(document.querySelectorAll('.modal button')).map(b=>b.textContent)});
  return out;
})()
