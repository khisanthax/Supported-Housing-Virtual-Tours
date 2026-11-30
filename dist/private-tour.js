// Copy only fields used by the editor and viewer. Human-readable labels need staff review.
const fields=(obj,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(obj,k)).map(k=>{
  const v=obj[k];
  if(v!==null && typeof v==='object')throw Error('Invalid tour field: '+k);
  return [k,v];
}));
function lists(obj,keys){
  return Object.fromEntries(keys.filter(k=>Object.hasOwn(obj,k)).map(k=>{
    if(!Array.isArray(obj[k])||obj[k].some(v=>typeof v!=='string'))throw Error('Invalid tour list.');
    return [k,[...obj[k]]];
  }));
}
const links=room=>room.links.map(l=>fields(l,['target','pairId','pending','yaw','pitch']));
function grid(g){
  return {...fields(g,['version','mode']),...lists(g,['manual','blocked','inferred']),
    positions:Object.fromEntries(Object.entries(g.positions).map(([id,p])=>[id,fields(p,['x','y'])]))};
}
export function cleanTour(t){
 const tour={...fields(t,['id','title','subtitle','startRoom']),rooms:t.rooms.map(r=>({
  ...fields(r,['id','name','roomName','description']),image:'images/'+r.id+'.jpg',
  initialView:fields(r.initialView,['yaw','pitch','fov','roll']),links:links(r)
 }))};
 if(t.builder)tour.builder={...fields(t.builder,['version']),...lists(t.builder,['unplaced','missing','excluded'])};
 if(t.grid)tour.grid=grid(t.grid);
 if(t.layoutCheckpoint){
   const c=t.layoutCheckpoint,s=c.layout;
   tour.layoutCheckpoint={...fields(c,['version','created']),layout:{grid:grid(s.grid),...lists(s,['unplaced','excluded']),rooms:s.rooms.map(r=>({id:r.id,links:links(r)}))}};
 }
 return tour;
}
