import {beginOperation} from './operation-trace.js';
import { exportBackup, readBackup } from './backup-ui.js';
import runtime from './editor-runtime.js';
const {edition,storage:{loadDraft,saveDraft,completeDraft},getAccess,can,applyAccess}=runtime;
const words=edition.words;
import {createArrowObjects,canDeletePair} from './arrow-objects.js';
import {createUploadWorkspace} from './upload-workspace.js';
import { reviewBatch } from './batch-review.js';
import { inspectJpeg, validateDraft, deleteRoom, retargetConnection, removeConnection } from './tour-package.js';
import { blankApartment, addIncompleteRoom, retainConnections, unplace } from './builder-data.js';
import { gridFor, gridEdges, reconcileGrid, moveGridRoom, toggleGridConnection, manualGridConnection } from './room-grid.js';
import { validateApartment } from './tour-data.js';
import { captureLayout, restoreLayout, resetLayout, LayoutUndo } from './layout-state.js';
import { placeDoorway } from './doorway-data.js';
import {graphMode,enablePanorama,generateLayout,reviewTour,publicationView,reachable} from './graph-tour.js';
import { createDoorwayDrag } from './doorway-drag.js';
const $ = id => document.getElementById(id);
const el = (tag,text,cls) => {const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
const button=(text,action,cls='')=>{const b=el('button',text,cls);b.type='button';b.onclick=()=>Promise.resolve().then(action).catch(error=>say(error.message));return b;};
function say(text){$('guide-status').textContent=text;}
async function verify(blob){const {width,height}=await inspectJpeg(blob);if(blob.size>4*1024*1024||width>8192||height>4096)throw Error('Use a stitched 2:1 JPEG up to 4 MiB and 8192 × 4096.');const end=new Uint8Array(await blob.slice(-2).arrayBuffer());if(end[0]!==255||end[1]!==217)throw Error('JPEG is truncated.');const url=URL.createObjectURL(blob);try{const img=new Image();img.src=url;await img.decode();}finally{URL.revokeObjectURL(url);}}
export async function createGuidedEditor({showTour,currentRoom,coordinatesAt,pausePanning}) {
  const access=await getAccess();
  document.body.classList.add('guided');
  const oldMain=document.querySelector('body>main');oldMain.hidden=true;document.querySelector('body>.header').hidden=true;
  const shell=el('div',null,'guided-shell');
  shell.innerHTML=`<nav class="guide-nav" aria-label="${edition.localOnly?'Local navigation':'Staff navigation'}"><h2>Supported Housing</h2></nav><div class="guide-main"><header class="guide-heading"><a href="${edition.gallery}">← Gallery</a><label>Apartment name<input id="guide-title" maxlength="120" aria-label="Apartment name"></label><p id="guide-status" role="status">${words.opening}</p></header><nav id="guide-steps" class="guide-steps" aria-label="Build apartment"></nav><div class="guide-actions"><button id="guide-add-stitch">ADD STITCH</button><button id="guide-add-room">ADD ROOM</button><button id="guide-undo" disabled>Undo</button><button id="guide-reset">Reset Layout</button><button id="guide-generate">Regenerate Layout</button><button id="guide-workflow">Use panorama connections</button><button id="guide-restore" hidden>Restore Reset Checkpoint</button><button id="guide-drawer" aria-expanded="true">Photos ▾</button><button id="guide-backup">Export Backup</button><label class="guide-file">Import Backup<input id="guide-import" type="file" accept=".shtour,.zip,application/zip"></label><input id="guide-files" type="file" hidden multiple accept="image/jpeg,.jpg,.jpeg,.zip,application/zip"><input id="guide-replace" type="file" hidden accept="image/jpeg,.jpg,.jpeg"></div><details id="tour-review"><summary id="review-summary">Tour Review</summary><div id="review-items"></div><div id="guide-arrows" aria-label="Doorway directions"></div></details><section id="upload-workspace" aria-label="Upload Stitches"></section><div id="guide-workspace" class="guide-workspace"><aside id="filmstrip" class="filmstrip" aria-label="Uploaded stitches"></aside><section class="guide-grid-panel" aria-label="Review layout"><div class="guide-grid-toolbar"><h2 id="guide-step-title">Upload Photos</h2><div><button id="guide-fit">Fit</button><button id="guide-zoom-out" aria-label="Zoom grid out">−</button><button id="guide-zoom-in" aria-label="Zoom grid in">+</button></div></div><p id="guide-hint">Connect doorways in the panorama first. This is a relationship diagram, not a surveyed floor plan.</p><div id="guide-grid-viewport"><div id="guide-grid" role="group" aria-label="Apartment room grid"></div></div><div id="guide-cell-tools"><label>Column<select id="guide-col" aria-label="Grid column"></select></label><label>Row<select id="guide-row" aria-label="Grid row"></select></label><button id="guide-place">Place selected stitch</button><label>Connect selected to<select id="guide-target" aria-label="Connect selected to"></select></label><button id="guide-connect">Connect rooms</button></div></section></div><section id="guide-panorama" hidden><p id="guide-view-note"></p><p id="doorway-instructions" hidden>Drag a room handle onto its doorway. Tap or press Enter on a handle, then tap the doorway or press Enter to place at the centre. Room names still open viewpoints. Click a positioned arrow to inspect; drag to move; double-click or double-tap to delete with confirmation. Keyboard: Shift+Arrow keys move; Delete opens confirmation.</p><label id="guide-another-label" hidden><input id="guide-another" type="checkbox"> New doorway to the same viewpoint (intentional extra connection)</label><div id="guide-viewer"></div><div class="guide-publish-actions"><button id="guide-publish" hidden>${words.finish}</button><button id="guide-start">Make selected viewpoint the start</button></div></section><footer class="guide-footer"><button id="guide-prev">← Back</button><span id="guide-count"></span><button id="guide-next">Next →</button></footer></div>`;
  document.body.append(shell);for(const [label,href]of edition.navigation){const a=el('a',label);a.href=href;shell.querySelector('.guide-nav').append(a);}
  for(const control of shell.querySelectorAll('button,input,select'))control.disabled=true;
  $('guide-viewer').append($('tour'),document.querySelector('.room-strip'));
  let draft,revision=0,selected,step=new URL(location.href).searchParams.has('view')?4:1,busy=false,urls=[],zoom=1,placement=null,replacementId;
  if(!can(access,'apartment.edit'))step=4;
  const names=['Upload Stitches','Connect Rooms','Review Layout',words.finishStep];
  const saved=await loadDraft();
  if(saved){draft={tour:saved.tour,images:saved.images};revision=saved.revision;validateDraft(draft);draft.tour.builder??={version:1,unplaced:[],missing:[]};draft.tour.grid=gridFor(draft.tour);draft.tour.grid.version=2;}
  else {draft={tour:blankApartment(),images:new Map()};revision=await saveDraft(draft,0);}
  selected=draft.tour.startRoom||draft.tour.rooms[0]?.id;
  const history=new LayoutUndo();
  const uploads=createUploadWorkspace({host:$('upload-workspace'),url:previewUrl,files:files=>$('guide-files').onchange({target:{files,value:''}}),addRoom:()=>$('guide-add-room').click(),renameGroup:name=>dialog('Rename Room',(d,close)=>{const input=el('input');input.value=name;input.setAttribute('aria-label','Room name');d.append(input,button('Save room name',async()=>{const value=input.value.trim();if(!value||value.length>80)throw Error('Enter a room name up to 80 characters.');await change(n=>{for(const r of n.tour.rooms)if(r.roomName===name)r.roomName=value;});close();}));}),assign:(id,name)=>change(n=>{const r=n.tour.rooms.find(r=>r.id===id);if(name)r.roomName=name;else delete r.roomName;}).catch(()=>{}),preview:async id=>{selected=id;await go(2);},rename,replace:id=>{replacementId=id;$('guide-replace').click();},remove:async id=>{if(!confirm(words.deleteViewpoint))return;await change(n=>{const deleted=deleteRoom(n,id);n.tour=deleted.tour;n.images=deleted.images;selected=n.tour.rooms[0]?.id;});}});
  const room=()=>draft.tour.rooms.find(r=>r.id===selected);
  const doorDrag=createDoorwayDrag({isEditing:()=>step===2,canStart:()=>step===2&&!busy,currentRoom,coordinatesAt,pausePanning,onStart:cancelPlacement,onSelect:target=>beginDoor(target),onPlace:dropDoor,say});
  const objects=createArrowObjects({editing:()=>step===2&&!busy,currentRoom,inspect:index=>{cancelPlacement();},remove:index=>deleteDoor(index),move:async(index,dx,dy)=>{const r=currentRoom(),l=r.links[index];await dropDoor({fromId:r.id,targetId:l.target,index,point:{yaw:Math.max(-Math.PI,Math.min(Math.PI,l.yaw+dx)),pitch:Math.max(-Math.PI/2,Math.min(Math.PI/2,l.pitch+dy))}});}});
  let deletingDoor=false;
  async function deleteDoor(index){if(busy||deletingDoor)return;const from=currentRoom(),link=from?.links[index];if(!link)return;const target=draft.tour.rooms.find(r=>r.id===link.target),pair=link.pairId,reliable=canDeletePair(draft.tour,from,link);cancelPlacement();objects.clear();deletingDoor=true;const confirmation=dialog('Delete doorway connection?',(d,close)=>{d.append(el('p',from.name+' ↔ '+target.name),el('p','This removes the selected doorway and its matching return doorway. Both rooms and their photographs will be kept.'),el('p',reliable?'Selected doorway: '+pair:'Legacy arrow has no reliable pair identity. No deletion is permitted until the relationship is reviewed.'),button('Delete Doorway',async()=>{if(!reliable){say('No reliable return-pair identity. No connection was deleted; review legacy directions before changing them.');close();return;}close();await change(n=>{const r=n.tour.rooms.find(r=>r.id===from.id);const i=pair?r.links.findIndex(l=>l.pairId===pair&&l.target===link.target):r.links.indexOf(r.links[index]);if(i<0)throw Error('Doorway changed. Reopen it before deleting.');n.tour.layoutCheckpoint??={version:1,created:Date.now(),layout:captureLayout(n.tour)};removeConnection(n.tour,r,i);},'Doorway deleted. Undo restores the pair.',undefined,'Delete doorway');}));});confirmation.addEventListener('close',()=>{deletingDoor=false;},{once:true});}
  const clone=()=>({tour:structuredClone(draft.tour),images:new Map(draft.images)});
  let unsaved;
  const recovery=el('section');
  recovery.hidden=true;
  $('guide-status').after(recovery);
  window.addEventListener('beforeunload',event=>{if(unsaved){event.preventDefault();event.returnValue='';}});
  async function retryEdit(){
    if(busy || !unsaved)return;
    busy=true;
    try{await persistEdit(unsaved);}
    catch(error){offerRecovery(error);}
    finally{busy=false;lockControls(false);}
  }
  window.addEventListener('online',()=>{if(unsaved?.retryOnline){unsaved.retryOnline=false;retryEdit();}});
  function offerRecovery(error){
    unsaved.retryOnline=!!error.temporary && !error.retryAfter;
    const conflict=error.status===409;
    recovery.replaceChildren(el('p',conflict?'Someone saved a newer version. Download your unsaved work before reopening the latest draft.':'Your edit is still in this tab. Keep it open until the save succeeds.'));
    if(error.status===401){
      const signIn=el('a','Sign in again');
      signIn.href='/staff';signIn.target='_blank';signIn.rel='noopener';
      recovery.append(el('p','Sign in to the same staff account in another tab, then return here and retry.'),signIn);
    }
    if(!conflict)recovery.append(button('Retry saving',retryEdit));
    recovery.append(button('Back up unsaved edit',()=>exportBackup(unsaved.next)));
    if(conflict)recovery.append(button('Open latest draft',()=>{if(confirm('Discard the unsaved copy in this tab and open the latest cloud draft?')){unsaved=null;location.reload();}}));
    recovery.hidden=false;say(error.message);
  }
  async function persistEdit(edit){
    revision=await saveDraft(edit.next,revision,edit.progress,{trace:edit.trace});
    if(edit.label)history.record(draft.tour,edit.next.tour,edit.label);
    draft=edit.next;unsaved=null;recovery.hidden=true;render();
    if(step===2||step===4)await view();
    say(edit.message);
  }
  async function change(mutate,message=words.saved,progress=()=>{},label,suppliedTrace){
    if(!can(access,'apartment.edit'))throw Error('This tour is read-only. Open Edit from the Gallery.');
    if(edition.localOnly&&!graphMode(draft.tour)&&label!=='Choose panorama workflow')throw Error('Open Connect Rooms and choose Use panorama connections before editing this older tour. Its saved data is unchanged.');
    if(unsaved){
      if(suppliedTrace && suppliedTrace===unsaved.trace){await retryEdit();if(unsaved)throw Error('Save still pending.');return;}
      throw Error('Resolve the unsaved edit before making another change.');
    }
    if(busy)throw Error('Please wait for this save to finish.');busy=true;lockControls(true);say('Saving…');
    const trace=suppliedTrace??beginOperation('editor',new URL(location.href).searchParams.get('apartment'));const stage=/doorway/i.test(label??'')?(/delete/i.test(label)?'doorway-delete':/move|reposition/i.test(label)?'doorway-move':'doorway-place'):/layout|room|grid/i.test(label??'')?'layout-change':'viewpoint-change';trace.mark(stage);
    try{const next=clone();if(!next.tour.rooms.length)enablePanorama(next.tour);mutate(next);reconcileGrid(next.tour);validateDraft(next);if(next.tour.rooms.length>draft.tour.rooms.length)trace.mark('room-create',{count:next.tour.rooms.length-draft.tour.rooms.length});const edit={next,trace,label,progress,message};
      try{await persistEdit(edit);}catch(error){if(!edition.localOnly&&(error.temporary||[401,409,429,507].includes(error.status)))unsaved=edit;throw error;}}
    catch(error){render();if(unsaved)offerRecovery(error);else say(error.message+words.kept);throw error;}
    finally{busy=false;lockControls(false);}
  }
  function lockControls(locked){for(const control of document.querySelectorAll('.guide-main button,.guide-main input,.guide-main select,.guide-dialog button'))control.disabled=locked;if(!locked){$('guide-prev').disabled=step===1;syncUndo();doorDrag.decorate(draft.tour.rooms);}}
  function syncUndo(){$('guide-reset').disabled=busy||!Object.keys(draft.tour.grid.positions).length;$('guide-undo').disabled=busy||!history.latest;$('guide-undo').title=history.latest?'Undo '+history.latest.label:'No recent layout changes';$('guide-restore').hidden=step!==3||!draft.tour.layoutCheckpoint;}
  async function view(){
    const rooms=draft.tour.rooms.filter(r=>draft.images.has(r.id)&&(step===2||!draft.tour.builder.excluded?.includes(r.id)));
    if(!rooms.length){$('guide-view-note').textContent='Attach at least one stitch to open the panorama.';$('guide-viewer').hidden=true;return;}
    $('guide-viewer').hidden=false;const ids=new Set(rooms.map(r=>r.id));
    const tour={...draft.tour,grid:undefined,builder:undefined,layoutCheckpoint:undefined,rooms:rooms.map(r=>({...r,links:r.links.filter(l=>ids.has(l.target))})),startRoom:ids.has(draft.tour.startRoom)?draft.tour.startRoom:rooms[0].id};
    await showTour(tour,new Map([...draft.images].filter(([id])=>ids.has(id))),ids.has(selected)?selected:tour.startRoom,true);
    doorDrag.decorate(draft.tour.rooms);if(busy)lockControls(true);
    $('guide-view-note').textContent=step===2?'Drag a destination room onto its actual doorway, or choose a handle and tap the doorway.':words.preview;
  }
  function issues(){return reviewTour(draft.tour).filter(i=>i.severity==='blocker').map(i=>i.message);}
  async function go(n){if(busy)return;if(!can(access,'apartment.edit'))n=4;objects.clear();doorDrag.cancel();step=n;cancelPlacement();if(n===3&&graphMode(draft.tour)&&draft.tour.rooms.some(r=>!draft.tour.grid.positions[r.id]&&!draft.tour.builder.excluded?.includes(r.id))){await change(t=>generateLayout(t.tour),'Layout generated from saved doorway connections.',undefined,'Generate layout');}if(n===3&&matchMedia('(max-width:620px)').matches){$('guide-workspace').classList.add('drawer-collapsed');$('guide-drawer').setAttribute('aria-expanded','false');}render();if((step===2||step===4))await view();}
  function previewUrl(id){const blob=draft.images.get(id);if(!blob)return '';const url=URL.createObjectURL(blob);urls.push(url);return url;}
  function select(id){selected=id;render();$('filmstrip').querySelector('.stitch-card.selected')?.scrollIntoView({block:'nearest',inline:'nearest'});}
  function startDrag(event,id){
    if(busy||!event.isPrimary||event.button!==0)return;selected=id;const source=event.currentTarget;source.setPointerCapture(event.pointerId);
    const ghost=el('div',draft.tour.rooms.find(r=>r.id===id).name,'guide-drag-ghost');document.body.append(ghost);
    const move=e=>{ghost.style.left=e.clientX+12+'px';ghost.style.top=e.clientY+12+'px';};move(event);
    const end=e=>{source.onpointermove=source.onpointerup=source.onpointercancel=null;ghost.remove();if(e.type==='pointercancel')return;const board=$('guide-grid'),rect=board.getBoundingClientRect();if(e.clientX<rect.left||e.clientX>=rect.right||e.clientY<rect.top||e.clientY>=rect.bottom)return;const col=Math.floor((e.clientX-rect.left)/(rect.width/Number(board.dataset.cols))),row=Math.floor((e.clientY-rect.top)/(rect.height/Number(board.dataset.rows)));place(id,col,row).catch(error=>say(error.message));};
    source.onpointermove=move;source.onpointerup=source.onpointercancel=end;
  }
  async function place(id,x,y){if(!edition.capabilities.adjacency&&!graphMode(draft.tour))throw Error('Choose Use panorama connections before moving this older layout.');await change(next=>{retainConnections(next.tour);moveGridRoom(next.tour,id,x,y);},graphMode(draft.tour)?'Diagram tile moved. Doorway connections unchanged.':'Legacy tile moved; review suggested connections.',undefined,'Move room');}
  function render(){
    urls.forEach(URL.revokeObjectURL);urls=[];$('guide-title').value=draft.tour.title;
    $('guide-steps').replaceChildren(...names.map((name,i)=>{const b=button((i+1)+'. '+name,()=>go(i+1));b.setAttribute('aria-current',step===i+1?'step':'false');return b;}));
    $('guide-step-title').textContent=names[step-1];$('upload-workspace').hidden=step!==1;$('guide-workspace').hidden=step!==3;$('tour-review').hidden=step===1;uploads.render(draft);for(const id of ['guide-add-stitch','guide-add-room','guide-backup'])$(id).hidden=step!==1;document.querySelector('.guide-file').hidden=step!==1;$('guide-undo').hidden=step!==2&&step!==3;$('guide-reset').hidden=step!==3;$('guide-restore').hidden=step!==3||!draft.tour.layoutCheckpoint;$('guide-drawer').hidden=step!==3;$('guide-panorama').hidden=(step===1||step===3);$('guide-cell-tools').hidden=step===1;
    $('doorway-instructions').hidden=step!==2;$('guide-another-label').hidden=step!==2;syncUndo();$('guide-publish').hidden=step!==4||!can(access,'apartment.edit');$('guide-start').hidden=step!==2;$('guide-prev').disabled=step===1;$('guide-next').hidden=step===4;
    $('guide-count').textContent=draft.tour.rooms.length+' viewpoints'+(step===1?'': ' · '+draft.tour.rooms.filter(r=>!reachable(draft.tour).has(r.id)&&!draft.tour.builder.excluded?.includes(r.id)).length+' unconnected');
    const strip=$('filmstrip');strip.replaceChildren(el('h2','Your stitched photos'));
    if(!draft.tour.rooms.length)strip.append(el('p','No photographs yet. Choose ADD STITCH to begin.','guide-empty'));
    for(const r of draft.tour.rooms){
      const card=el('article',null,'stitch-card'+(r.id===selected?' selected':''));card.dataset.room=r.id;
      const choose=button('',()=>select(r.id),'stitch-select');const img=el('img');img.alt='Preview of '+r.name;img.src=previewUrl(r.id);img.hidden=!draft.images.has(r.id);choose.append(img,el('strong',r.name),el('small',draft.tour.builder.excluded?.includes(r.id)?'Excluded · JPEG retained':!draft.images.has(r.id)?'No stitch attached':!reachable(draft.tour).has(r.id)?'Unconnected':'Connected'));choose.setAttribute('aria-label','Select stitch '+r.name);
      const menu=button('⋯',()=>actions(r.id),'stitch-menu');menu.setAttribute('aria-label','Actions for '+r.name);
      const drag=button('↗ Drag / Select',()=>{select(r.id);say('Tap an empty square or use the column and row controls.');},'stitch-drag');drag.setAttribute('aria-label','Drag stitch '+r.name);drag.onpointerdown=e=>startDrag(e,r.id);
      card.append(choose,menu,drag);card.oncontextmenu=e=>{e.preventDefault();actions(r.id);};strip.append(card);
    }
    const board=$('guide-grid');board.replaceChildren();
    const positions=Object.values(draft.tour.grid.positions),cols=Math.min(8,Math.max(4,...positions.map(p=>p.x+1))),rows=Math.min(8,Math.max(4,...positions.map(p=>p.y+1)));
    board.dataset.cols=cols;board.dataset.rows=rows;
    const viewport=$('guide-grid-viewport'),width=Math.max(220,viewport.clientWidth-16),height=Math.max(250,viewport.clientHeight-16);const cell=Math.max(110,Math.min(width/cols,height/rows))*zoom;
    board.style.width=cols*cell+'px';board.style.height=rows*cell+'px';board.style.setProperty('--cell',cell+'px');
    for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
      const cellButton=button('',()=>{if(selected)place(selected,x,y);else say('Select a stitch first.');},'guide-cell');cellButton.style.left=x*cell+'px';cellButton.style.top=y*cell+'px';cellButton.setAttribute('aria-label',`Place selected in column ${x+1} row ${y+1}`);board.append(cellButton);
    }
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('width',cols*cell);svg.setAttribute('height',rows*cell);svg.classList.add('guide-lines');board.append(svg);
    const unconnected=draft.tour.rooms.filter(r=>!reachable(draft.tour).has(r.id)&&!draft.tour.builder.excluded?.includes(r.id));
    if(graphMode(draft.tour)&&unconnected.length){const label=el('div','Unconnected section: '+unconnected.map(r=>r.name).join(', '),'guide-unconnected-label');label.style.left='5px';label.style.top=(Math.min(...unconnected.map(r=>draft.tour.grid.positions[r.id]?.y??8))-.3)*cell+'px';board.append(label);}
    for(const edge of gridEdges(edition.capabilities.adjacency?draft.tour:{...draft.tour,grid:{...draft.tour.grid,mode:'graph'}})){
      const p=draft.tour.grid.positions[edge.a.id],q=draft.tour.grid.positions[edge.b.id];if(!p||!q)continue;
      const x1=(p.x+.5)*cell,y1=(p.y+.5)*cell,x2=(q.x+.5)*cell,y2=(q.y+.5)*cell,line=document.createElementNS(svg.namespaceURI,'line');
      for(const [k,v]of Object.entries({x1,y1,x2,y2,stroke:edge.enabled?'#2b7957':'#9b4a42','stroke-width':3,'stroke-dasharray':edge.enabled?'0':'6 4'}))line.setAttribute(k,v);svg.append(line);
      const toggle=button(edge.enabled?'−':'+',()=>change(n=>toggleGridConnection(n.tour,edge.key),'Connection saved.',undefined,'Toggle connection'),'guide-edge');toggle.style.left=(x1+x2)/2-20+'px';toggle.style.top=(y1+y2)/2-20+'px';toggle.setAttribute('aria-label',`${edge.enabled?'Remove':'Restore'} connection ${edge.a.name} to ${edge.b.name}`);board.append(toggle);
    }
    for(const r of draft.tour.rooms){const p=draft.tour.grid.positions[r.id];if(!p)continue;
      const tile=el('article',null,'guide-tile'+(selected===r.id?' selected':''));tile.dataset.room=r.id;tile.style.left=p.x*cell+5+'px';tile.style.top=p.y*cell+5+'px';tile.style.width=tile.style.height=cell-10+'px';
      const photo=button('',()=>select(r.id),'guide-tile-photo');photo.setAttribute('aria-label','Select tile '+r.name);const img=el('img');img.alt='';img.src=previewUrl(r.id);img.hidden=!draft.images.has(r.id);photo.append(img);
      const name=el('input');name.value=r.name;name.maxLength=80;name.setAttribute('aria-label','Name viewpoint '+r.id);name.onchange=()=>{const value=name.value.trim();if(!value){say('Enter a room or viewpoint name.');name.value=r.name;return;}change(n=>{const room=n.tour.rooms.find(t=>t.id===r.id);if(room.roomName===room.name)room.roomName=value;room.name=value;}).catch(()=>{});};
      const drag=button('↔ Move',()=>select(r.id),'tile-move');drag.setAttribute('aria-label','Move '+r.name);drag.onpointerdown=e=>startDrag(e,r.id);drag.onkeydown=e=>{const d={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];if(d){e.preventDefault();place(r.id,p.x+d[0],p.y+d[1]).finally(()=>document.querySelector('.guide-tile[data-room="'+r.id+'"] .tile-move')?.focus({preventScroll:true})).catch(error=>say(error.message));}};
      tile.append(photo,name,drag);board.append(tile);
    }
    for(const id of ['guide-col','guide-row']){const old=$(id).value;$(id).replaceChildren(...Array.from({length:8},(_,i)=>new Option(String(i+1),i)));if(old)$(id).value=old;}
    $('guide-target').replaceChildren(...draft.tour.rooms.filter(r=>r.id!==selected).map(r=>new Option(r.name,r.id)));
    const arrows=$('guide-arrows');arrows.replaceChildren();
    const items=reviewTour(draft.tour);$('review-summary').textContent='Tour Review — '+items.filter(i=>i.severity!=='info').length+(items.filter(i=>i.severity!=='info').length===1?' item to check':' items to check');const review=$('review-items');review.replaceChildren();for(const item of items){const row=el('div',null,'review-item '+item.severity);row.append(el('p',(item.severity==='blocker'?'Must fix: ':item.severity==='warning'?'Check: ':'Info: ')+item.message));if(item.room){row.append(button(item.index===undefined?'View room':'Go to doorway',async()=>{selected=item.room;await go(2);if(item.index!==undefined&&draft.images.has(item.room))beginDoor(item.target,item.index);}));if(draft.tour.builder.missing.includes(item.room))row.append(button('Attach stitch',()=>{replacementId=item.room;$('guide-replace').click();}));if(item.index===undefined&&!draft.tour.builder.excluded?.includes(item.room))row.append(button('Exclude unused stitch',()=>exclude(item.room)));}review.append(row);}if(!items.length)review.append(el('p','All active viewpoints and arrows are ready.','guide-ready'));$('guide-workflow').hidden=step!==2||graphMode(draft.tour);$('guide-generate').hidden=step!==3;

    for(const r of draft.tour.rooms)r.links.forEach((link,index)=>{
      const target=draft.tour.rooms.find(t=>t.id===link.target),item=el('div',null,'guide-arrow-row '+(link.pending?'pending':'positioned'));
      item.append(button(`${r.name} → ${target?.name??link.target}${r.links.filter(l=>l.target===link.target).length>1?' · Doorway '+(index+1):''} · ${draft.tour.builder.excluded?.includes(r.id)?'Excluded · saved direction':link.pending?'Needs position':'Positioned'}`,async()=>{
        if(!draft.images.has(r.id))throw Error('Attach a stitch to this room first.');selected=r.id;await go(2);if(!link.pending){objects.inspect(document.querySelector('#pano .hotspot[data-door-index="'+index+'"]'),index);return;}beginDoor(link.target,index);$('tour').scrollIntoView({block:'nearest'});$('place-on-pano').focus({preventScroll:true});say('Tap the actual doorway. Press Escape to cancel.');
      }));
      item.append(button('Change destination',()=>destination(r.id,index)),button('Delete arrow',async()=>{if(confirm('Delete this two-way doorway connection?'))await change(n=>{n.tour.layoutCheckpoint??={version:1,created:Date.now(),layout:captureLayout(n.tour)};removeConnection(n.tour,n.tour.rooms.find(t=>t.id===r.id),index);},'Doorway removed.',undefined,'Delete doorway');}));arrows.append(item);
    });
    if(busy)lockControls(true);
  }
  function dialog(title,build){const d=el('dialog',null,'guide-dialog');const h=el('h2',title);h.id='guide-dialog-title';d.setAttribute('aria-labelledby',h.id);d.append(h);document.body.append(d);const close=()=>{d.close();d.remove();};build(d,close);d.append(button('Cancel',close,'secondary'));d.showModal();return d;}
  function actions(id){selected=id;const r=room();dialog('Stitch actions',(d,close)=>{
    d.append(button('Replace Stitch',()=>{close();replacementId=id;$('guide-replace').click();}));
    d.append(button(draft.tour.builder.excluded?.includes(id)?'Include in tour':'Exclude unused stitch',async()=>{close();await exclude(id);}));
    d.append(button('Rename Viewpoint',()=>{close();rename(id);}));
    d.append(button('Remove from Grid',async()=>{close();await change(n=>unplace(n.tour,id),'Returned to Unplaced. Existing doorway connections were retained.',undefined,'Unplace room');}));
    d.append(button('Delete Stitch',async()=>{if(!confirm(words.deleteStitch))return;close();await change(n=>{const deleted=deleteRoom(n,id);n.tour=deleted.tour;n.images=deleted.images;selected=n.tour.rooms[0]?.id;});}));
  });}
  async function exclude(id){if(!graphMode(draft.tour)&&!confirm('Use panorama connections for publication selection? Saved positions and doorways stay; adjacency will stop creating doors. A checkpoint and Undo preserve the earlier mode.'))return;await change(n=>{if(!graphMode(n.tour))n.tour.layoutCheckpoint??={version:1,created:Date.now(),layout:captureLayout(n.tour)};enablePanorama(n.tour);n.tour.builder.excluded??=[];const list=n.tour.builder.excluded;n.tour.builder.excluded=list.includes(id)?list.filter(i=>i!==id):[...list,id];},'Publication selection saved. Original JPEG retained. Review any active arrows targeting an excluded room.',undefined,'Exclude/include viewpoint');}
  function rename(id){dialog('Rename Viewpoint',(d,close)=>{const input=el('input');input.value=draft.tour.rooms.find(r=>r.id===id).name;input.setAttribute('aria-label','Viewpoint name');d.append(input,button('Save name',async()=>{const value=input.value.trim();if(!value)throw Error('Enter a name.');await change(n=>n.tour.rooms.find(r=>r.id===id).name=value);close();}));});}
  function destination(id,index){dialog('Change doorway destination',(d,close)=>{const select=el('select');select.setAttribute('aria-label','Destination');draft.tour.rooms.filter(r=>r.id!==id).forEach(r=>select.add(new Option(r.name,r.id)));d.append(select,button('Save destination',async()=>{await change(n=>retargetConnection(n.tour,n.tour.rooms.find(r=>r.id===id),index,select.value),'Destination saved.',undefined,'Change destination');close();}));});}
  $('guide-generate').onclick=async()=>{if(!confirm('Regenerate only this relationship diagram from saved doorways? Navigation and JPEGs remain. Undo restores manual positions.'))return;await change(n=>generateLayout(n.tour,{regenerate:true}),'Layout regenerated. Doorways unchanged.',undefined,'Regenerate layout');};
  $('guide-workflow').onclick=async()=>{if(!confirm('Use doorway connections as the source of truth? Saved tiles and connections stay; adjacency will stop creating new doors.'))return;await change(n=>{n.tour.layoutCheckpoint??={version:1,created:Date.now(),layout:captureLayout(n.tour)};enablePanorama(n.tour);},'Panorama workflow enabled. Existing layout and links retained.',undefined,'Choose panorama workflow');};
  $('guide-title').onchange=()=>{const value=$('guide-title').value.trim();if(value)change(n=>n.tour.title=value).catch(()=>{});else say('Enter an apartment name.');};
  $('guide-add-stitch').onclick=()=>{$('guide-workspace').classList.remove('drawer-collapsed');$('guide-drawer').setAttribute('aria-expanded','true');$('guide-files').click();};
  $('guide-files').onchange=async e=>{const files=[...e.target.files];e.target.value='';try{await reviewBatch(files,draft,verify,async (chosen,progress,trace)=>{
    await change(next=>{for(const row of chosen){let r=next.tour.rooms.find(r=>r.id===row.assignment);if(!r){const id=addIncompleteRoom(next.tour,row.name);r=next.tour.rooms.find(r=>r.id===id);}r.name=row.name;next.images.set(r.id,row.file);next.tour.builder.missing=next.tour.builder.missing.filter(id=>id!==r.id);selected=r.id;}},'Stitches saved. Open Connect Rooms to drag room handles onto doorways.',progress,undefined,trace);
  },{localOnly:edition.localOnly});}catch(error){say(error.message);}};
  $('guide-replace').onchange=async e=>{const file=e.target.files[0],id=replacementId;e.target.value='';if(!file)return;try{await verify(file);dialog('Replace Stitch',(d,close)=>{const image=el('img');const url=URL.createObjectURL(file);image.src=url;image.alt='Replacement panorama preview';image.style.width='100%';d.addEventListener('close',()=>URL.revokeObjectURL(url),{once:true});d.append(image,el('p',words.replace),button('Save replacement',async()=>{await change(n=>{n.images.set(id,file);n.tour.builder.missing=n.tour.builder.missing.filter(r=>r!==id);},'Stitch replaced in private draft. Review doorway arrows for changed camera orientation.');close();}));});}catch(error){say(error.message);}};
  $('guide-add-room').onclick=()=>dialog('Add Room',(d,close)=>{const name=el('input');name.placeholder='Room name';name.maxLength=80;name.setAttribute('aria-label','New room name');const select=el('select');select.setAttribute('aria-label','Attach stitch');select.add(new Option('No stitch yet — upload later',''));draft.tour.rooms.forEach(r=>select.add(new Option(r.name,r.id)));const file=el('input');file.type='file';file.accept='image/jpeg,.jpg,.jpeg';file.setAttribute('aria-label','Upload room stitch');d.append(name,select,file,el('p','Reuse a room name to group multiple viewpoints. An incomplete room stays private.'),button('Add room',async()=>{const value=name.value.trim();if(!value)throw Error('Enter a room name.');const upload=file.files[0];if(upload)await verify(upload);await change(n=>{if(select.value&&!upload){n.tour.rooms.find(r=>r.id===select.value).roomName=value;selected=select.value;}else{selected=addIncompleteRoom(n.tour,value);if(upload){n.images.set(selected,upload);n.tour.builder.missing=n.tour.builder.missing.filter(id=>id!==selected);}}});close();}));});
  $('guide-place').onclick=()=>{if(selected)place(selected,Number($('guide-col').value),Number($('guide-row').value)).catch(error=>say(error.message));};
  $('guide-connect').onclick=()=>{if(selected)change(n=>manualGridConnection(n.tour,selected,$('guide-target').value),'Connection saved.',undefined,'Connect rooms').catch(error=>say(error.message));};
  $('guide-fit').onclick=()=>{zoom=1;render();};$('guide-zoom-in').onclick=()=>{zoom=Math.min(2,zoom+.25);render();};$('guide-zoom-out').onclick=()=>{zoom=Math.max(.5,zoom-.25);render();};
  $('guide-drawer').onclick=()=>{const collapsed=$('guide-workspace').classList.toggle('drawer-collapsed');$('guide-drawer').setAttribute('aria-expanded',String(!collapsed));};
  $('guide-prev').onclick=()=>go(Math.max(1,step-1));$('guide-next').onclick=()=>go(Math.min(4,step+1));
  $('guide-start').onclick=()=>{if(selected)change(n=>n.tour.startRoom=selected).catch(error=>say(error.message));};
  $('guide-backup').onclick=async()=>{try{await exportBackup(draft);say('Encrypted backup download started.');}catch(error){say(error.message);}};
  $('guide-import').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;try{const imported=await readBackup(f);if(!confirm(words.importConfirm))return;await change(n=>{n.tour=imported.tour;n.images=imported.images;n.tour.builder??={version:1,unplaced:[],missing:[]};n.tour.grid=gridFor(n.tour);n.tour.grid.version=2;selected=n.tour.rooms[0]?.id;});}catch(error){say(error.message);}};
  $('guide-publish').onclick=async()=>{try{if(!can(access,'apartment.edit'))throw Error('This tour is read-only.');if(!edition.localOnly)validateApartment(draft.tour);if(issues().length)throw Error(issues().join(' '));if(!confirm(words.finishConfirm))return;const result=await completeDraft(revision);if(result?.revision)revision=result.revision;say(words.finished);}catch(error){say(error.message);}};
  function cancelPlacement(){placement=null;$('place-on-pano').hidden=true;$('cancel-on-pano').hidden=true;}
  function beginDoor(target,index){
    if(step!==2||busy)return;const from=currentRoom();if(!from||from.id===target)throw Error('Choose a different viewpoint.');
    placement={id:from.id,target,index,another:$('guide-another').checked&&index===undefined};$('place-on-pano').hidden=false;$('cancel-on-pano').hidden=false;$('tour').scrollIntoView({block:'nearest'});$('place-on-pano').focus({preventScroll:true});say('Tap the doorway, or press Enter to place at the current view centre. Escape cancels.');
  }
  async function dropDoor({fromId,targetId,index,point,another}){
    if(currentRoom()?.id!==fromId)throw Error('The room changed. Choose the doorway again.');
    await change(n=>placeDoorway(n.tour,fromId,targetId,point,{index,another:another??($('guide-another').checked&&index===undefined)}),draft.tour.rooms.find(r=>r.id===fromId).name+' → '+draft.tour.rooms.find(r=>r.id===targetId).name+(index===undefined?' saved.':' arrow moved.'),undefined,'Place doorway');$('guide-another').checked=false;
  }
  $('place-on-pano').onclick=async event=>{if(!placement)return;const p=placement;try{const point=coordinatesAt(event);cancelPlacement();await dropDoor({fromId:p.id,targetId:p.target,index:p.index,another:p.another,point});document.querySelector('.destination-handle[data-destination="'+p.target+'"]')?.focus({preventScroll:true});}catch(error){say(error.message);}};
  $('cancel-on-pano').onclick=cancelPlacement;document.addEventListener('keydown',e=>{if(e.key==='Escape'){const target=placement?.target;cancelPlacement();if(target)document.querySelector('.destination-handle[data-destination="'+target+'"]')?.focus({preventScroll:true});}});
  $('guide-reset').onclick=async()=>{if(!confirm(words.resetConfirm))return;try{await change(n=>resetLayout(n.tour),'Layout reset. All stitches are Unplaced. Undo or Restore Reset Checkpoint can recover navigation.',undefined,'Reset Layout');$('guide-undo').focus({preventScroll:true});}catch(error){say(error.message);}};
  $('guide-restore').onclick=async()=>{if(!confirm('Restore the first reset layout checkpoint? Current JPEGs and names stay unchanged.'))return;try{await change(n=>restoreLayout(n.tour,n.tour.layoutCheckpoint.layout),'Reset checkpoint restored.',undefined,'Restore checkpoint');}catch(error){say(error.message);}};
  $('guide-undo').onclick=async()=>{const entry=history.latest;if(!entry||busy)return;try{await change(n=>restoreLayout(n.tour,entry.layout),'Undid '+entry.label+'.');history.applied();syncUndo();const focus=history.latest?$('guide-undo'):document.querySelector('.destination-handle:not(:disabled)')??$('guide-steps').querySelector('[aria-current=step]');focus?.focus({preventScroll:true});}catch(error){say(error.message);}};
  new ResizeObserver(()=>{if((step===1||step===3))renderGridSize();}).observe($('guide-grid-viewport'));
  function renderGridSize(){const board=$('guide-grid');if(!board.children.length)return;const cols=Number(board.dataset.cols),rows=Number(board.dataset.rows),v=$('guide-grid-viewport');const cell=Math.max(110,Math.min(Math.max(220,v.clientWidth-16)/cols,Math.max(250,v.clientHeight-16)/rows))*zoom;board.style.transform='';if(Math.abs(parseFloat(board.style.width)-cols*cell)>1)render();}
  lockControls(false);render();await go(step);applyAccess(access);say(words.ready);
  return { get editing(){return step===2&&can(access,'apartment.edit');},roomChanged(r){if((step===2||step===4)){selected=r.id;if(placement&&placement.id!==r.id)cancelPlacement();doorDrag.decorate(draft.tour.rooms);}},bindDoorDrag(node,index,target){doorDrag.bindArrow(node,index,target);objects.bind(node,index);},inspectDoor(index,node){objects.inspect(node,index);},selectDoor(index){const r=currentRoom();if(r){selected=r.id;beginDoor(r.links[index].target,index);}} };
}
