import {cleanJpeg} from './photo-privacy.js';
import {cleanTour} from './private-tour.js';
import {beginOperation} from './operation-trace.js';
import {recoverRequest} from '/sharing/request-recovery.js';
const uploadKeys = new WeakMap();
const newKey = () => crypto.randomUUID().replaceAll('-', '');
let pendingPayload, pendingKey, pendingTrace;
let apartment = new URLSearchParams(location.search).get('apartment');
let savedPhotos = new Map();

async function request(path, options) {
  if (!options?.method || options.headers?.['Idempotency-Key']) {
    try {
      return await recoverRequest('/api/staff/' + path, options, async response => {
        const image = path.includes('/images/');
        const value = image ? await response.blob() : await response.json();
        return value;
      });
    } catch (error) {
      if (error.status === 401 && !options?.method) location.assign('/staff');
      throw error;
    }
  }
  const response = await fetch('/api/staff/' + path, options);
  if (response.status === 401) location.assign('/staff');
  if (!response.ok) throw new Error((await response.json()).error);
  return response;
}

export async function loadDraft() {
  apartment=new URLSearchParams(location.search).get('apartment');
  if (!apartment) return null;
  const trace=beginOperation('apartment',apartment);trace.mark('open');try{
  const { tour, photos, revision } = await request('drafts/' + apartment,{headers:trace.headers()});
  const rooms=tour.rooms.filter(r=>Object.hasOwn(photos,r.id));
  const images=new Map();
  for(let i=0;i<rooms.length;i+=2){
    await Promise.all(rooms.slice(i,i+2).map(async room=>{
      images.set(room.id,await request(`tours/${apartment}/images/${room.id}?version=${revision}`,{headers:trace.headers()}));
    }));
  }
  savedPhotos = new Map([...images].map(([room, blob]) => [room, { blob, id: photos[room] }]));
  trace.mark('open',{status:200,count:images.size});return { tour, images, revision };
  }catch(error){trace.mark('open',{status:500});throw error;}finally{trace.send();}
}

async function performSaveDraft({ tour, images }, revision, progress = () => {}, options = {}) {
  for (const image of images.values()) {
    if (image.size > 4 * 1024 * 1024) throw new Error('Each cloud JPEG must be 4 MiB or smaller.');
  }
  const uploaded = new Map();
  for (const [room, blob] of images) {
    let photo = savedPhotos.get(room);
    if (photo?.blob !== blob) {
      progress('Uploading ' + tour.rooms.find(item => item.id === room).name + ' (' + (uploaded.size + 1) + ' of ' + images.size + ')…');
      if (!uploadKeys.has(blob)) uploadKeys.set(blob, newKey());
      let result;
      try {
        result = await request('photos'+(options.purpose==='uploads'?'?purpose=uploads&apartment='+apartment:apartment?'?apartment='+encodeURIComponent(apartment):''), { method: 'POST', headers: { 'Content-Type': 'image/jpeg','Idempotency-Key':uploadKeys.get(blob),...options.trace?.headers() }, body: new Blob([cleanJpeg(new Uint8Array(await blob.arrayBuffer()))],{type:"image/jpeg"}) });
      } catch (error) {
        if(error.status===410)uploadKeys.delete(blob);
        throw error;
      }
      photo = { blob, id: result.id };
      savedPhotos.set(room, photo);
    }
    uploaded.set(room, photo);
  }
  progress('Saving shared draft…');
  const body = JSON.stringify({
      tour:cleanTour(tour), photos: Object.fromEntries([...uploaded].map(([room, photo]) => [room, photo.id])),
      replacement: apartment, expectedVersion: revision, draft: true,...(options.purpose==='uploads'?{purpose:'uploads'}:{})
    });
  if (body !== pendingPayload) {pendingPayload = body; pendingKey = newKey();}
  let result;
  try {
    result = await request('apartments', {method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':pendingKey,...options.trace?.headers()},body});
  } catch (error) {
    if(error.status===410) {
      for(const [room,blob] of images) {
        if(uploadKeys.has(blob))savedPhotos.delete(room);
      }
      for(const blob of images.values())uploadKeys.delete(blob);
    }
    throw error;
  }
  pendingPayload = pendingKey = undefined;
  for(const blob of images.values())uploadKeys.delete(blob);
  apartment = result.id;
  savedPhotos = uploaded;
  history.replaceState(null, '', '?apartment=' + apartment + (new URLSearchParams(location.search).has('legacy') ? '&legacy=1' : ''));
  return result.version;
}

export async function saveDraft(draft,revision,progress=()=>{},options={}){const trace=options.trace??(pendingTrace??=beginOperation(options.purpose==='uploads'?'upload':'editor',apartment));trace.mark('save',{count:draft.images.size});try{const result=await performSaveDraft(draft,revision,progress,{...options,trace});trace.mark('save',{status:201,count:draft.images.size});pendingTrace=null;return result;}catch(e){trace.mark('save',{status:400});trace.retry();throw e;}finally{trace.send();}}

export async function completeDraft(revision){await request('apartments/'+apartment,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'publish',privacyReviewed:true,expectedVersion:revision})});return {revision};}
