import {getAccess,applyAccess,can} from './access-ui.js';
const access=await getAccess();
// Check any sealed downloads even if the user visits only the Gallery after a loss.
import('/offline/offline-store.js').then(async({storage,removeUnavailable})=>{
  if(!await storage('get','settings'))return;
  const response=await fetch('/api/staff/offline',{cache:'no-store'});
  if([401,403].includes(response.status))await storage('clear');
  else if(response.ok){
    const result=await response.json();
    await removeUnavailable(result.apartments.map(a=>a.id),result.policyStamp);
  }
}).catch(()=>{$('message').textContent='Could not check downloads. Open Available Offline before use.';});
import { exportApartment, importPackage } from './worker-import.js';
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
let data,busy=false,managing=false,uploads={queued:[],revision:0};const uploadSelection=new Set();
async function api(path,method='GET',body){const r=await fetch('/api/staff/'+path,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(r.status===401)location.replace('/staff');const d=await r.json();if(!r.ok)throw Error(d.error);return d;}
async function operate(task){if(busy)return;busy=true;try{await task();}catch(e){$('message').textContent=e.message;}finally{busy=false;}}
function action(text,task,cls='secondary'){const b=el('button',text,cls);b.type='button';b.onclick=()=>operate(task);return b;}
async function refresh(){data=await api('dashboard');if(access.permissions!==null)uploads=await api('uploads');$('manage-uploads').hidden=access.permissions===null||!can(access,'uploads.manage');$('uploads-controls').hidden=!managing;
$('staff-accounts').hidden=data.staffRole!=='administrator';$('catalog').replaceChildren();$('replace-apartment').replaceChildren(new Option('New apartment',''),...data.apartments.filter(a=>!a.archived).map(a=>new Option('Replace '+a.title,a.id)));
const family=a=>/^Synthetic (Willow(?: revised)?|Maple|Cedar)$/.exec(a.title)?.[1]?.replace(' revised','');
const latest=new Map();for(const a of data.apartments){const f=family(a);if(f&&(!latest.has(f)||a.recent>latest.get(f).recent))latest.set(f,a);}
const shown=data.apartments.filter(a=>managing||$('all-demos').checked||!family(a)||latest.get(family(a)).id===a.id);
for(const a of shown){const card=el('li',null,'gallery-card');card.dataset.apartment=a.id;if(managing){const label=el('label',null,'upload-choice'),c=el('input');c.type='checkbox';c.checked=uploadSelection.has(a.id);c.setAttribute('aria-label','Select '+a.title+' for Uploads');c.onchange=()=>{c.checked?uploadSelection.add(a.id):uploadSelection.delete(a.id);card.classList.toggle('upload-selected',c.checked);updateUploadSelection();};label.append(c,el('span','Select apartment'));card.append(label);card.classList.toggle('upload-selected',c.checked);}if(uploads.queued.includes(a.id))card.append(el('span','In Uploads','uploads-tag'));const image=el('img');image.alt='Starting-room panorama for '+a.title;image.loading='lazy';image.decoding='async';image.src='/api/staff/tours/'+a.id+'/thumbnail?version='+a.version;image.onerror=()=>{image.hidden=true;};card.append(image,el('h2',a.title),el('span',a.archived?'Archived':a.published?'Published':'Draft','badge'),el('p',(a.roomCount??a.viewpoints??0)+' rooms · '+(a.viewpoints??0)+' viewpoints'));
const tools=el('div',null,'actions');for(const [text,url]of [['View','/staff/editor/?view=1&apartment='+a.id],['Edit','/staff/editor/?apartment='+a.id],['Share','/staff/guest-links?apartment='+a.id]]){if(a.archived||text==='Share'&&!a.published){const b=action(text,()=>{});b.disabled=true;b.title=a.archived?'Restore this apartment first.':'Publish this apartment before sharing.';tools.append(b);}else{const link=el('a',text,'button secondary');link.href=url;tools.append(link);}}
const more=el('details');more.append(el('summary','Manage apartment'));const controls=el('div',null,'actions');controls.append(action('Export .shtour',()=>exportApartment(a.id,a.title)));for(const [kind,label]of a.archived?[['restore','Restore as draft']]:[['publish','Publish latest draft'],['unpublish','Unpublish'],['archive','Archive'],['remove','Remove']]){if(kind==='unpublish'&&!a.published)continue;controls.append(action(label,async()=>{if(['remove','publish'].includes(kind)&&!confirm(kind==='remove'?'Remove '+a.title+'? It will leave the Gallery now. Cleanup will erase all its versions. Check for a records hold and save any needed backup first.':'I checked every room, mirror, and label for names, people, mail, and addresses. Publish this version?'))return;await api('apartments/'+a.id,'PATCH',{action:kind,expectedVersion:a.version,privacyReviewed:kind==='publish'});await refresh();$('message').textContent=kind==='publish'?'Publication requested. New images may need about a minute.':'Apartment updated.';},kind==='remove'?'danger':'secondary'));}more.append(controls);const f=family(a);if(f){const count=data.apartments.filter(r=>family(r)===f).length;if(count>1)card.append(el('p',count+' saved demo records · Show all to access earlier copies.'));}card.append(tools,more);$('catalog').append(card);}
$('message').textContent=data.apartments.length?'Showing '+shown.length+' of '+data.apartments.length+' saved records · Draft edits stay private until published.':'No apartments yet. Choose NEW APARTMENT.';applyAccess(access);updateUploadSelection();}
$('import').onsubmit=e=>{e.preventDefault();operate(async()=>{const f=e.target.elements.package.files[0],replacement=$('replace-apartment').value;if(!f)return;await importPackage(f,replacement,data.apartments.find(a=>a.id===replacement)?.version);e.target.reset();await refresh();$('message').textContent='Backup imported as a private draft.';});};
function summary(s){
 return (s.hold?'Records hold is on. ':'')+s.pending+' old or removed versions to clear. '+s.eligible+' unused photos ready to erase. '+
 (s.unused-s.eligible)+' waiting for the '+s.days+' day limit from upload. '+
 (s.pending||s.eligible?'Check again after each batch. ':s.unused?'Check again later. ':'No pending items in app storage. ')+
 'Shared photos still in use and separate backups stay in place.';
}
if(can(access,'storage.cleanup')){
 const report=el('details'),list=el('ul');
 report.append(el('summary','Removed apartments by ID'),list);
 async function check(){
  const s=await api('cleanup');
  list.replaceChildren(...s.removed.map(r=>el('li',r.id+' · '+(r.pending?'Removed from view. Versions pending cleanup.':'Versions permanently removed from app storage. Check unused photos separately.'))));
  $('message').textContent=summary(s);
  return s;
 }
 $('cleanup').after(action('Check storage',check),report);
 $('cleanup').onclick=()=>operate(async()=>{
  const s=await check();
  if(s.hold||!confirm(summary(s)+'\n\nErase up to 50 versions and 10 unused photos across this site? This cannot be undone. Check for a hold and keep required backups first.'))return;
  const result=await api('cleanup','POST',{});
  const after=await check();
  $('message').textContent='This batch erased '+result.versions+' versions and '+result.photos+' photos. '+summary(after);
 });
}
$('sign-out').onclick=()=>operate(async()=>{try{await api('sign-out','POST',{});}
 finally{
  const channel=new BroadcastChannel('housing-staff-offline');channel.postMessage('sign-out');channel.close();
  try{const {storage}=await import('/offline/offline-store.js');await storage('clear');}
  catch{alert('Could not clear offline files. Clear this site’s browser data on the device.');}
 }
 location.replace('/staff');});
$('all-demos').onchange=()=>refresh().catch(e=>$('message').textContent=e.message);
refresh().then(()=>{for(const control of document.querySelectorAll('button:disabled,#all-demos')){if(control.id==='sign-out'||control.id==='cleanup'||control.id==='all-demos'||control.closest('#import'))control.disabled=false;}}).catch(e=>$('message').textContent=e.message);

function updateUploadSelection(){for(const id of ['uploads-add','uploads-remove'])$(id).disabled=!uploadSelection.size;$('uploads-selection').textContent=uploadSelection.size+' selected';}
$('manage-uploads').onclick=()=>operate(async()=>{managing=!managing;uploadSelection.clear();$('manage-uploads').setAttribute('aria-pressed',String(managing));await refresh();});
for(const [id,actionName]of [['uploads-add','add'],['uploads-remove','remove']])$(id).onclick=()=>operate(async()=>{await api('uploads','PATCH',{action:actionName,apartments:[...uploadSelection],expectedRevision:uploads.revision});uploadSelection.clear();await refresh();$('message').textContent=actionName==='add'?'Selected apartments added to Uploads.':'Removed from Uploads only. Apartment photos, drafts and guest access are unchanged.';});

if (access.passwordAccounts) {
  const dialog = $('password-dialog'), form = $('personal');
  $('account-security').hidden=false;
  $('account-security').onclick=()=>operate(async()=>{const {settings}=await import('./factor-ui.js');await settings();});
  $('change-password').hidden = false;
  $('change-password').onclick = () => dialog.showModal();
  $('cancel-change').onclick = () => dialog.close();
  dialog.onclose = () => { form.reset(); $('password-status').textContent = ''; };
  window.addEventListener('pagehide', () => { dialog.close(); form.reset(); });
  form.onsubmit = async event => {
    event.preventDefault();
    const buttons = form.querySelectorAll('button');
    for (const button of buttons) button.disabled = true;
    dialog.oncancel = event => event.preventDefault();
    $('password-status').textContent = 'Saving…';
    try {
      const r = await fetch('/api/staff/change-password',{
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify(Object.fromEntries(new FormData(form)))
      });
      const result = await r.json();
      if (!r.ok) {
        $('password-status').textContent = result.error;
        return;
      }
      dialog.close();
      $('message').textContent = 'Password saved. Your other online sign-ins have ended.';
    } catch {
      form.reset();
      $('password-status').textContent = 'We could not confirm the change. Sign in with your new password first. If needed, try the old one or ask an Administrator for help.';
    } finally {
      dialog.oncancel = null;
      for (const button of buttons) button.disabled = false;
    }
  };
}
