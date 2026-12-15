import {appCode} from './synthetic-totp.mjs';
import { appendUploadViewpoints } from '../dist/uploads-data.js';
import { validatePolicy } from '../cloudflare/policy-store.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker, { StaffLogin } from '../cloudflare/worker.mjs';
import { hashStaffPassword } from '../cloudflare/staff-password.mjs';
import { moveGridRoom } from '../dist/room-grid.js';
import { blankApartment, addIncompleteRoom } from '../dist/builder-data.js';
import { resetLayout,restoreLayout } from '../dist/layout-state.js';
import {enablePanorama} from '../dist/graph-tour.js';

const origin = 'https://synthetic-test.workers.dev';
const adminPassword = 'Synthetic administrator password';
const editorPassword = 'Synthetic staff editor password';
const replacementPassword = 'Synthetic replacement password';
const digest = value => createHash('sha256').update(value).digest('hex');

async function fixture(t, { uac = false } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-01-01T00:00:30Z') });
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  database.exec(await readFile(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8'));
  if(uac)database.exec(await readFile(new URL('../cloudflare/uac-schema.sql',import.meta.url),'utf8'));
  if(uac)database.exec(await readFile(new URL('../cloudflare/uploads-schema.sql',import.meta.url),'utf8'));
  if(uac)database.exec(await readFile(new URL('../cloudflare/diagnostics-schema.sql',import.meta.url),'utf8'));
  const d1 = {
    withSession(mode) {
      assert.equal(mode, 'first-primary');
      return d1;
    },
    prepare(sql) {
      return { bind: (...args) => ({
        first: () => database.prepare(sql).get(...args),
        all: () => ({ results: database.prepare(sql).all(...args) }),
        run() {
          const statement = database.prepare(sql);
          return statement.columns().length
            ? { results: statement.all(...args) }
            : { meta: statement.run(...args) };
        }
      }) };
    },
    async batch(statements) {
      // Execute each mock D1 batch atomically, including when logins overlap.
      database.exec('BEGIN');
      try {
        const result = statements.map(statement => statement.run());
        database.exec('COMMIT');
        return result;
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    }
  };
  const env = {
    TOUR_UAC:uac?'1':undefined, DB: d1, SYNTHETIC_EDGE_PILOT: '1', PILOT_ORIGIN: origin, GUEST_CODE_KEY: 'a'.repeat(64),
    STAFF_ACCOUNTS: '1', STAFF_AUTH_MODE: 'password', TOUR_API_BACKEND: 'durable-object'
  };
  const delegated = [];
  const passwordWork = [];
  const actors = new Map();
  const binding = { getByName(name) {
    if (!actors.has(name)) actors.set(name, new StaffLogin({storage:Object.assign(new Map(),{put:Map.prototype.set})}, env));
    return { fetch(request) {
      const target = new URL(request.url);
      if (target.origin === origin) delegated.push(`${request.method} ${target.pathname}`);
      else passwordWork.push(target.pathname);
      return actors.get(name).fetch(request);
    } };
  } };
  env.STAFF_LOGIN = binding;
  const outbound = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('Password mode attempted an outbound request');
  });
  const raw = (path, {
    method = 'GET', cookie = '', body, ip = 'test', forwardedClient = '', requestOrigin = origin, contentType='application/json'
  } = {}) => worker.fetch(new Request(origin + path, {
    method,
    headers: {
      Cookie: cookie, Origin: requestOrigin, 'Content-Type': contentType,
      'CF-Connecting-IP': ip, 'X-Staff-Login-Client': forwardedClient
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  }), env);
  const seeds=new Map();
  const request=async(path,options)=>{
    const response=await raw(path,options);
    if(response.status!==202||path!=='/api/staff/sign-in')return response;
    const data=await response.clone().json();
    if(!data.ticket)return response;
    const seed=data.setup||seeds.get(data.username);
    if(!data.setup)t.mock.timers.tick(30000);
    const result=await raw(path,{method:'POST',body:{ticket:data.ticket,code:appCode(seed)}});
    if(result.ok)seeds.set(data.username,seed);
    return result;
  };
  const signIn = (username, password, { ip = username, ...options } = {}) =>
    request('/api/staff/sign-in', { method: 'POST', body: { username, password }, ip, ...options });
  return { database, env, binding, outbound, delegated, passwordWork, request, signIn, raw, seeds };
}

async function finishPassword(request,username,receipt,newPassword,confirmation=newPassword) {
  const {temporaryPassword:password}=await receipt.json();
  assert.ok(password && receipt.headers.get('Cache-Control').includes('no-store'));
  return request('/api/staff/sign-in',{method:'POST',ip:username,body:{username,password,newPassword,confirmation}});
}

function session(response) {
  assert.equal(response.status, 200);
  const header = response.headers.get('Set-Cookie');
  assert.match(header, /^__Host-sht_staff=[A-Za-z0-9_-]{43};/);
  assert.match(header, /(?:^|;\s*)Secure(?:;|$)/);
  assert.match(header, /(?:^|;\s*)HttpOnly(?:;|$)/);
  assert.match(header, /(?:^|;\s*)Path=\/(?:;|$)/);
  assert.match(header, /(?:^|;\s*)SameSite=Strict(?:;|$)/);
  assert.match(header, /(?:^|;\s*)Max-Age=[1-9]\d*(?:;|$)/);
  assert.doesNotMatch(header, /(?:^|;\s*)Domain=/i);
  return header.split(';')[0];
}

test('diagnostic trace IDs survive Worker/DO boundaries, admin filters/export data exclude secrets and Staff cannot inspect',async t=>{
 const {database,env,request,signIn}=await fixture(t,{uac:true});env.DIAGNOSTICS_ENABLED='1';env.SCHEMA_REQUIRED='4';env.APP_BUILD='abcdef12';
 for(const [name,pw,role]of [['admin',adminPassword,'administrator'],['staff',editorPassword,'editor']])database.prepare('INSERT INTO staff_accounts(username,password_verifier,role) VALUES(?,?,?)').run(name,hashStaffPassword(pw),role);
 const admin=session(await signIn('admin',adminPassword)),staff=session(await signIn('staff',editorPassword));
 const trace='VT-'+'b'.repeat(32);
 const r=await worker.fetch(new Request(origin+'/api/staff/apartments',{method:'POST',headers:{Cookie:admin,Origin:origin,'Content-Type':'application/json','X-Operation-ID':trace},body:JSON.stringify({tour:blankApartment(),photos:{}})}),env);assert.equal(r.status,201);assert.equal(r.headers.get('X-Operation-ID'),trace);
 assert.equal((await request('/api/staff/diagnostics',{cookie:staff})).status,403);assert.equal((await request('/api/staff/diagnostics')).status,401);
 const data=await(await request('/api/staff/diagnostics?operation='+trace,{cookie:admin})).json();assert.ok(data.operations.length);assert.ok(data.operations.some(d=>d.actor==='admin'&&d.saved==='confirmed'));assert.ok(!JSON.stringify(data).includes(adminPassword));assert.ok(!JSON.stringify(data).includes(admin.split('=')[1]));
 assert.equal((await request('/api/staff/events',{cookie:staff,method:'POST',body:{operation:trace,category:'editor',message:editorPassword,events:[{stage:'doorway-place',status:200,password:editorPassword}]}})).status,200);
 assert.ok(!JSON.stringify(database.prepare('SELECT * FROM diagnostic_operations').all()).includes(editorPassword));
 assert.equal((await request('/api/staff/diagnostics',{cookie:admin,method:'PUT',body:{level:'normal',days:0,max_rows:2000}})).status,400);
 t.mock.timers.setTime(Date.now()+3600001);const expired=await request('/api/staff/me',{cookie:staff});assert.equal(expired.status,401);assert.equal(expired.headers.get('X-Error-Code'),'SESSION_EXPIRED');
});

test('migration retry receipt makes a committed new import idempotent and remains scoped, private and non-replacing',async t=>{
 const {database,request,signIn}=await fixture(t,{uac:true});database.prepare('INSERT INTO staff_accounts(username,password_verifier,role) VALUES(?,?,?)').run('staff',hashStaffPassword(editorPassword),'editor');const cookie=session(await signIn('staff',editorPassword)),key='c'.repeat(32),tour=blankApartment('Synthetic migration');
 database.prepare('INSERT INTO uac_policy VALUES(?,?,1,?,?)').run('role:staff',JSON.stringify({'apartment.create':true,'backup.import':true}),'admin',Date.now());
 const body={tour,photos:{},purpose:'import',importKey:key};const first=await(await request('/api/staff/apartments',{cookie,method:'POST',body})).json();assert.ok(first.id);const again=await(await request('/api/staff/apartments',{cookie,method:'POST',body})).json();assert.equal(again.id,first.id);assert.equal(again.replayed,true);assert.equal(database.prepare('SELECT COUNT(*) n FROM versions').get().n,1);assert.equal(database.prepare('SELECT COUNT(*) n FROM shares').get().n,0);assert.equal(database.prepare('SELECT available FROM versions').get().available,Number.MAX_SAFE_INTEGER);
 assert.equal((await request('/api/staff/apartments',{cookie,method:'POST',body:{...body,replacement:first.id,expectedVersion:1}})).status,400);
 database.prepare('INSERT OR REPLACE INTO uac_policy VALUES(?,?,1,?,?)').run('user:staff',JSON.stringify({scope:{mode:'selected',apartments:[]}}),'admin',Date.now());assert.equal((await request('/api/staff/apartments',{cookie,method:'POST',body})).status,403);
});

test('Uploads queue requires individual supervisor designation, scoped membership, current revisions and non-destructive removal',async t=>{
 const {database,request,signIn}=await fixture(t,{uac:true});
 for(const [username,role,password] of [['admin','administrator',adminPassword],['staff','editor',editorPassword]])database.prepare('INSERT INTO staff_accounts(username,password_verifier,role) VALUES(?,?,?)').run(username,hashStaffPassword(password),role);
 const admin=session(await signIn('admin',adminPassword)),staff=session(await signIn('staff',editorPassword)),a='a'.repeat(32),b='b'.repeat(32),tour=blankApartment();
 for(const apartment of [a,b])database.prepare('INSERT INTO versions VALUES(?,?,?,?,?,?)').run(apartment,1,'Synthetic '+apartment[0],JSON.stringify(tour),'{}',Number.MAX_SAFE_INTEGER);
 const queue=async(cookie,action,apartments,expectedRevision)=>request('/api/staff/uploads',{cookie,method:'PATCH',body:{action,apartments,expectedRevision}});
 assert.equal((await queue(staff,'add',[a],0)).status,403);
 assert.throws(()=>validatePolicy('role:staff',{'uploads.manage':true}));
 assert.equal((await queue(admin,'add',[a,b],0)).status,200);assert.equal((await queue(admin,'remove',[a],0)).status,409);
 database.prepare('INSERT INTO uac_policy VALUES(?,?,1,?,?)').run('user:staff',JSON.stringify({scope:{mode:'selected',apartments:[a]},overrides:{'uploads.manage':'allow'}}),'admin',Date.now());
 assert.equal((await queue(staff,'remove',[b],1)).status,403);
 const before=database.prepare('SELECT * FROM versions').all();
 assert.equal((await queue(staff,'remove',[a],1)).status,200);assert.deepEqual(database.prepare('SELECT * FROM versions').all(),before);
 assert.equal((await queue(staff,'add',[a],2)).status,200);
 assert.equal(database.prepare('SELECT role FROM staff_accounts WHERE username=?').get('staff').role,'editor');
 assert.deepEqual((await(await request('/api/staff/uploads',{cookie:staff})).json()).apartments.map(a=>a.id),[a]);
 database.prepare('UPDATE uac_policy SET value=? WHERE key=?').run(JSON.stringify({scope:{mode:'selected',apartments:[a]},overrides:{}}),'user:staff');
 assert.equal((await queue(staff,'remove',[a],3)).status,403);
 assert.equal((await request('/api/staff/uploads')).status,401);
 assert.equal(database.prepare("SELECT COUNT(*) n FROM activity_history WHERE action='uploads.queue.add'").get().n,3);
 assert.equal(database.prepare("SELECT COUNT(*) n FROM activity_history WHERE action='uploads.queue.remove'").get().n,1);
});

test('quick uploads enforce upload permission and queue on binary/save paths, add only unplaced viewpoints and preserve publication',async t=>{
 const {database,env,request,signIn}=await fixture(t,{uac:true});
 for(const [username,role,password]of [['admin','administrator',adminPassword],['staff','editor',editorPassword]])database.prepare('INSERT INTO staff_accounts(username,password_verifier,role) VALUES(?,?,?)').run(username,hashStaffPassword(password),role);
 const admin=session(await signIn('admin',adminPassword)),staff=session(await signIn('staff',editorPassword)),a='a'.repeat(32),b='b'.repeat(32),tour=JSON.parse(await readFile(new URL('../cloudflare/sample.json',import.meta.url),'utf8'));
 const photos=Object.fromEntries(tour.rooms.map((r,i)=>[r.id,String(i+1).repeat(32)]));for(const id of Object.values(photos))database.prepare('INSERT INTO photos VALUES(?,100,1)').run(id);
 database.prepare('INSERT INTO versions VALUES(?,?,?,?,?,?)').run(a,1,tour.title,JSON.stringify(tour),JSON.stringify(photos),Date.now()-1);
 const publication=database.prepare('SELECT * FROM versions').get();
 database.prepare('INSERT INTO uac_policy VALUES(?,?,1,?,?)').run('user:staff',JSON.stringify({scope:{mode:'selected',apartments:[a]},overrides:{'apartment.edit':'deny'}}),'admin',Date.now());
 await request('/api/staff/uploads',{cookie:admin,method:'PATCH',body:{action:'add',apartments:[a],expectedRevision:0}});
 const next=appendUploadViewpoints(tour,['New stitch']),newPhoto='f'.repeat(32),nextPhotos={...photos,[next.ids[0]]:newPhoto};database.prepare('INSERT INTO photos VALUES(?,100,1)').run(newPhoto);database.prepare('INSERT INTO photo_ownership VALUES(?,?)').run(newPhoto,'staff');
 const save=body=>request('/api/staff/apartments',{cookie:staff,method:'POST',body:{tour:next.tour,photos:nextPhotos,replacement:a,expectedVersion:1,purpose:'uploads',...body}});
 assert.equal((await save({purpose:undefined})).status,403);
 const corrupt=structuredClone(next.tour);corrupt.rooms[0].name='Tampered';assert.equal((await save({tour:corrupt})).status,400);
 assert.equal((await save({photos:{...nextPhotos,[tour.rooms[0].id]:newPhoto}})).status,400);
 assert.equal((await save({replacement:b})).status,403);
 assert.equal((await save({})).status,201);assert.equal((await save({})).status,409);
 assert.deepEqual(database.prepare('SELECT * FROM versions WHERE seq=1').get(),publication);
 assert.ok((await(await request('/api/staff/uploads',{cookie:staff})).json()).apartments[0].lastUpload.count===1);
 assert.ok(next.tour.builder.unplaced.includes(next.ids[0]));assert.deepEqual(next.tour.rooms.slice(0,tour.rooms.length),tour.rooms);
 let puts=0;env.PHOTOS={put:()=>{puts++;}};
 const jpeg=await readFile(new URL('../cloudflare/sample-images/living.jpg',import.meta.url));
 const upload=()=>worker.fetch(new Request(origin+'/api/staff/photos?purpose=uploads&apartment='+a,{method:'POST',headers:{Cookie:staff,Origin:origin,'Content-Type':'image/jpeg'},body:jpeg}),env);
 database.prepare('UPDATE uac_policy SET value=? WHERE key=?').run(JSON.stringify({scope:{mode:'selected',apartments:[a]},overrides:{'image.upload':'deny'}}),'user:staff');
 assert.equal((await upload()).status,403);assert.equal(puts,0);
 database.prepare('UPDATE uac_policy SET value=? WHERE key=?').run(JSON.stringify({scope:{mode:'selected',apartments:[a]},overrides:{'apartment.edit':'deny'}}),'user:staff');
 assert.equal((await upload()).status,201);assert.equal(puts,1);
 for(let i=0;i<800;i++)database.prepare('INSERT INTO photo_age VALUES(?,?)').run('synthetic-quota-'+i,Date.now());
 assert.equal((await upload()).status,429);assert.equal(puts,1);
 assert.equal(database.prepare('SELECT MAX(seq) n FROM versions WHERE apartment=?').get(a).n,2);
 await request('/api/staff/uploads',{cookie:admin,method:'PATCH',body:{action:'remove',apartments:[a],expectedRevision:1}});
 assert.equal((await upload()).status,403);assert.equal(puts,1);assert.equal((await save({expectedVersion:2})).status,403);
 assert.deepEqual(database.prepare('SELECT * FROM versions WHERE seq=1').get(),publication);
 assert.ok(database.prepare("SELECT COUNT(*) n FROM activity_history WHERE resource=? AND action='uploads.photo' AND status=403").get(a).n>=2);
});

test('cloud graph publication and offline downloads project explicit exclusions while keeping the full shared draft',async t=>{
 const {database,env,request,signIn}=await fixture(t);
 database.prepare('INSERT INTO staff_accounts(username,password_verifier,role) VALUES(?,?,?)').run('admin',hashStaffPassword(adminPassword),'administrator');
 const cookie=session(await signIn('admin',adminPassword)),tour=enablePanorama(blankApartment());
 for(const name of ['Living Room','Dining Room','Unused'])addIncompleteRoom(tour,name);
 tour.builder.missing=['room-3'];tour.builder.excluded=['room-3'];
 const photos={'room-1':'a'.repeat(32),'room-2':'b'.repeat(32)};for(const id of Object.values(photos))database.prepare('INSERT INTO photos VALUES(?,100,1)').run(id);
 const saved=await request('/api/staff/apartments',{method:'POST',cookie,body:{tour,photos}});assert.equal(saved.status,201);const {id,version}=await saved.json();
 assert.ok((await(await request('/api/staff/offline',{cookie})).json()).apartments.some(a=>a.id===id));
 const offline=await(await request('/api/staff/offline/'+id+'/manifest',{cookie})).json();assert.equal(offline.tour.rooms.length,2);assert.equal(offline.images.length,2);
 assert.equal((await request('/api/staff/offline/'+id+'/images/room-3?revision='+version,{cookie})).status,404);
 assert.equal((await request('/api/staff/apartments/'+id,{method:'PATCH',cookie,body:{action:'publish',privacyReviewed:true,expectedVersion:version}})).status,200);
 t.mock.timers.setTime(Date.now()+61000);
 const share=await(await request('/api/staff/shares',{method:'POST',cookie,body:{apartments:[id],expires:Date.now()+300000,wordCount:3}})).json();
 const unlocked=await request('/api/guest/unlock',{method:'POST',body:{token:new URL(share.url).hash.slice(1),code:share.code}});assert.equal(unlocked.status,200);const guest=unlocked.headers.get('set-cookie').split(';')[0];
 assert.equal((await(await request('/api/guest/tours/'+id+'/manifest',{cookie:guest})).json()).rooms.length,2);
 env.PHOTOS={get(){throw Error('Excluded JPEG must not be read');}};
 assert.equal((await request('/api/guest/tours/'+id+'/images/room-3',{cookie:guest})).status,404);
 assert.equal((await(await request('/api/staff/drafts/'+id,{cookie})).json()).tour.rooms.length,3);
});

test('private tour dispatch preserves ingress identity, rejects cross-origin writes and supports rollback',async t=>{
 const {env,request}=await fixture(t);let forwarded;
 env.STAFF_LOGIN={getByName(name){assert.equal(name,'tour-api-v3');return {fetch(r){forwarded=r;return new Response('{}');}};}};
 assert.equal((await request('/api/guest/unlock',{method:'POST',body:{},ip:'real-source',forwardedClient:'spoofed'})).status,200);
 assert.equal(forwarded.headers.get('X-Staff-Login-Client'),'real-source');
 forwarded=null;assert.equal((await request('/api/staff/apartments',{method:'POST',body:{},requestOrigin:'https://other.example'})).status,403);assert.equal(forwarded,null);
 env.TOUR_API_BACKEND='worker';assert.equal((await request('/api/staff/drafts/'+'a'.repeat(32))).status,401);assert.equal(forwarded,null);
});

test('cloud grid drafts reject incomplete publication and thumbnails require current staff authorization', async t => {
  const { database, env, request, signIn } = await fixture(t);
  database.prepare('INSERT INTO staff_accounts(username,password_verifier,role) VALUES(?,?,?)')
    .run('admin', hashStaffPassword(adminPassword), 'administrator');
  const admin = session(await signIn('admin', adminPassword));
  const tour = JSON.parse(await readFile(new URL('../cloudflare/sample.json', import.meta.url)));
  tour.rooms.forEach(r => r.links = []);
  moveGridRoom(tour, tour.rooms[1].id, 1, 0);
  const photos = Object.fromEntries(tour.rooms.map((r,i) => [r.id, String(i+1).repeat(32)]));
  for (const photo of Object.values(photos)) database.prepare('INSERT INTO photos(id,bytes,ready) VALUES(?,1,1)').run(photo);
  const saved = await request('/api/staff/apartments', { method:'POST', cookie:admin, body:{tour,photos} });
  assert.equal(saved.status,201);
  const {id,version} = await saved.json();
  const publish = () => request('/api/staff/apartments/'+id,{method:'PATCH',cookie:admin,body:{action:'publish',privacyReviewed:true,expectedVersion:version}});
  assert.equal((await publish()).status,400);
  env.PHOTOS = { get: async () => new Uint8Array([255,216,255,217]) };
  const thumb = '/api/staff/tours/'+id+'/thumbnail';
  assert.equal((await request(thumb)).status,401);
  assert.equal((await request(thumb,{cookie:admin})).status,200);
  const invalid = structuredClone(tour); invalid.grid.positions[tour.rooms[1].id] = {x:0,y:0};
  assert.equal((await request('/api/staff/apartments',{method:'POST',cookie:admin,body:{tour:invalid,photos}})).status,400);
  database.prepare("UPDATE staff_accounts SET disabled=1 WHERE username='admin'").run();
  assert.equal((await request(thumb,{cookie:admin})).status,401);
});

test('cloud reset checkpoints survive saves, reject corruption and stale writes, and preserve publication and JPEG references',async t=>{
 const {database,request,signIn}=await fixture(t);
 database.prepare('INSERT INTO staff_accounts(username,password_verifier,role) VALUES(?,?,?)').run('admin',hashStaffPassword(adminPassword),'administrator');
 const admin=session(await signIn('admin',adminPassword)),tour=JSON.parse(await readFile(new URL('../cloudflare/sample.json',import.meta.url)));
 const photos=Object.fromEntries(tour.rooms.map((r,i)=>[r.id,String(i+1).repeat(32)]));for(const photo of Object.values(photos))database.prepare('INSERT INTO photos(id,bytes,ready) VALUES(?,1,1)').run(photo);
 resetLayout(tour,1);const checkpoint=structuredClone(tour.layoutCheckpoint);
 const saved=await request('/api/staff/apartments',{method:'POST',cookie:admin,body:{tour,photos}});assert.equal(saved.status,201);const {id,version}=await saved.json();
 const loaded=await(await request('/api/staff/drafts/'+id,{cookie:admin})).json();assert.deepEqual(loaded.tour.layoutCheckpoint,checkpoint);assert.deepEqual(loaded.photos,photos);
 const invalid=structuredClone(tour);invalid.layoutCheckpoint.layout.rooms[0].links=[{target:'invented',yaw:0,pitch:0}];assert.equal((await request('/api/staff/apartments',{method:'POST',cookie:admin,body:{tour:invalid,photos,replacement:id,expectedVersion:version}})).status,400);
 restoreLayout(tour,checkpoint.layout);assert.equal((await request('/api/staff/apartments',{method:'POST',cookie:admin,body:{tour,photos,replacement:id,expectedVersion:version}})).status,201);
 assert.equal((await request('/api/staff/apartments/'+id,{method:'PATCH',cookie:admin,body:{action:'publish',privacyReviewed:true,expectedVersion:version+1}})).status,200);
 const publication=database.prepare('SELECT * FROM versions WHERE apartment=? AND seq=?').get(id,version+1);
 resetLayout(tour,2);assert.deepEqual(tour.layoutCheckpoint,checkpoint);
 assert.equal((await request('/api/staff/apartments',{method:'POST',cookie:admin,body:{tour,photos,replacement:id,expectedVersion:version+1}})).status,201);
 assert.equal((await request('/api/staff/apartments',{method:'POST',cookie:admin,body:{tour,photos,replacement:id,expectedVersion:version+1}})).status,409);
 assert.deepEqual(database.prepare('SELECT * FROM versions WHERE apartment=? AND seq=?').get(id,version+1),publication);assert.equal(database.prepare('SELECT COUNT(*) AS n FROM photos').get().n,3);
});

test('blank and incomplete cloud apartments survive reload and remain excluded from publication and offline download',async t=>{
 const {database,request,signIn}=await fixture(t);
 database.prepare('INSERT INTO staff_accounts(username,password_verifier,role) VALUES(?,?,?)').run('admin',hashStaffPassword(adminPassword),'administrator');
 const admin=session(await signIn('admin',adminPassword));const tour=blankApartment('Synthetic empty apartment');
 const response=await request('/api/staff/apartments',{method:'POST',cookie:admin,body:{tour,photos:{}}});assert.equal(response.status,201);
 const {id,version}=await response.json();assert.equal((await(await request('/api/staff/drafts/'+id,{cookie:admin})).json()).tour.rooms.length,0);
 assert.equal((await request('/api/staff/apartments/'+id,{method:'PATCH',cookie:admin,body:{action:'publish',privacyReviewed:true,expectedVersion:version}})).status,400);
 assert.equal((await request('/api/staff/tours/'+id+'/thumbnail',{cookie:admin})).status,404);
 addIncompleteRoom(tour,'Kitchen');
 const saved=await request('/api/staff/apartments',{method:'POST',cookie:admin,body:{tour,photos:{},replacement:id,expectedVersion:version}});assert.equal(saved.status,201);
 const catalog=await(await request('/api/staff/offline',{cookie:admin})).json();assert.equal(catalog.apartments.some(a=>a.id===id),false);
 assert.equal((await request('/api/staff/offline/'+id+'/manifest',{cookie:admin})).status,409);
});

test('local staff accounts use private password operations and revoke sessions on reset, disable, expiry and logout', async t => {
  const { database, env, binding, outbound, delegated, passwordWork, request, signIn } = await fixture(t);
  const verifier = await hashStaffPassword(adminPassword);
  database.prepare('INSERT INTO staff_accounts (username, password_verifier, role) VALUES (?, ?, ?)')
    .run('admin', verifier, 'administrator');
  const accounts = '/api/staff/accounts';
  const dashboard = '/api/staff/dashboard';
  const create = (cookie, username = 'staff-editor', password) =>
    request(accounts, { method: 'POST', cookie, body: { username, password, role: 'editor' } });
  const change = (cookie, action, extra) => request(accounts, {
    method: 'PATCH', cookie, body: { username: 'staff-editor', action, ...extra }
  });

  assert.equal((await create('')).status, 401);
  assert.equal((await request(accounts)).status, 401);
  const signedOutPage = await request('/staff/accounts');
  assert.equal(signedOutPage.status, 303);
  assert.equal(signedOutPage.headers.get('Location'), '/staff');
  assert.equal((await request('/sharing/staff-accounts.js')).status, 401);
  assert.equal((await worker.fetch(new Request('https://staff-password.internal/verify', { method: 'POST' }), env)).status, 403);
  assert.equal((await signIn('admin', adminPassword, { requestOrigin: 'https://example.test' })).status, 403);
  delete env.STAFF_ACCOUNTS;
  env.STAFF_RANDOM_HASH = digest(adminPassword);
  assert.equal((await request('/api/staff/sign-in', { method: 'POST', body: { passphrase: adminPassword } })).status, 401);
  const beforeBindingFailure = delegated.length;
  delete env.STAFF_LOGIN;
  assert.equal((await signIn('admin', adminPassword)).status, 503);
  assert.equal(delegated.length, beforeBindingFailure);
  env.STAFF_LOGIN = binding;
  const admin = session(await signIn('ADMIN', adminPassword));
  assert.equal(delegated.at(-1), 'POST /api/staff/sign-in');
  assert.equal(passwordWork.at(-1), '/verify');
  assert.equal((await create(admin, 'staff-editor', 'too short')).status, 400);
  const issued=await create(admin);
  assert.equal(issued.status,201);
  assert.equal(delegated.at(-1), 'POST /api/staff/accounts');
  assert.equal(passwordWork.at(-1), '/hash');
  assert.equal((await create(admin, 'STAFF-EDITOR')).status, 409);
  const list = await request(accounts, { cookie: admin });
  assert.equal(list.status, 200);
  const data = await list.json();
  assert.equal(data.passwordAccounts, true);
  assert.deepEqual(data.accounts.map(({ username, role }) => [username, role]), [
    ['admin', 'administrator'], ['staff-editor', 'editor']
  ]);
  assert.ok(data.accounts.every(account => !Object.keys(account).some(key => /password|verifier/i.test(key))));
  const stored = database.prepare('SELECT password_verifier FROM staff_accounts WHERE username=?').get('staff-editor');
  assert.notEqual(stored.password_verifier, editorPassword);

  session(await finishPassword(request,'staff-editor',issued,editorPassword));
  assert.equal((await signIn('staff-editor', 'Incorrect synthetic password')).status, 401);
  const [firstEditor, secondEditor] = (await Promise.all([
    signIn('staff-editor', editorPassword), signIn('staff-editor', editorPassword)
  ])).map(session);
  assert.notEqual(firstEditor, secondEditor);
  assert.equal((await request(dashboard, { cookie: firstEditor })).status, 200);
  assert.equal((await request(dashboard, { cookie: secondEditor })).status, 200);
  assert.equal((await request(accounts, { cookie: firstEditor })).status, 403);
  assert.equal((await request('/staff/accounts', { cookie: firstEditor })).status, 403);
  assert.equal((await create(firstEditor, 'blocked-editor')).status, 403);
  assert.equal((await change(firstEditor, 'disable')).status, 403);
  assert.equal((await change(admin, 'reset', { password: 'too short' })).status, 400);
  assert.equal((await request(dashboard, { cookie: firstEditor })).status, 200);

  const reset=await change(admin,'reset');
  assert.equal(reset.status,200);
  assert.equal(delegated.at(-1), 'PATCH /api/staff/accounts');
  for (const cookie of [firstEditor, secondEditor]) {
    assert.equal((await request(dashboard, { cookie })).status, 401);
  }
  assert.equal((await signIn('staff-editor', editorPassword)).status, 401);
  const replacement=session(await finishPassword(request,'staff-editor',reset,replacementPassword));
  t.mock.timers.tick(60000);
  const tour = JSON.parse(await readFile(new URL('../cloudflare/sample.json', import.meta.url), 'utf8'));
  const photos = Object.fromEntries(tour.rooms.map((room, index) => [room.id, String(index + 1).repeat(32)]));
  for (const photo of Object.values(photos)) database.prepare('INSERT INTO photos (id,bytes,ready) VALUES (?,1,1)').run(photo);
  const saveDraft = (cookie, body) => request('/api/staff/apartments', { method: 'POST', cookie, body });
  const created = await saveDraft(replacement, { tour, photos });
  assert.equal(created.status, 201);
  const { id: apartment, version } = await created.json();
  const edit = { tour: { ...tour, title: 'Synthetic Editor revision' }, photos, replacement: apartment, expectedVersion: version };
  const saved = await saveDraft(replacement, edit);
  assert.equal(saved.status, 201);
  const { revision, tour: storedTour } = await (await request('/api/staff/drafts/' + apartment, { cookie: admin })).json();
  assert.equal(storedTour.title, edit.tour.title);
  assert.equal(revision, version + 1);
  const offlineManifest='/api/staff/offline/'+apartment+'/manifest';
  assert.equal((await request(offlineManifest)).status,401);
  assert.equal((await (await request(offlineManifest,{cookie:admin})).json()).expires,Date.now()+24*3600000);
  for (const hours of ['1','168']) {
    env.TOUR_OFFLINE_HOURS=hours;
    assert.equal((await (await request(offlineManifest,{cookie:admin})).json()).expires,Date.now()+Number(hours)*3600000);
  }
  for (const hours of ['0','169','1.5','invalid']) {
    env.TOUR_OFFLINE_HOURS=hours;
    assert.equal((await request(offlineManifest,{cookie:admin})).status,503);
  }
  delete env.TOUR_OFFLINE_HOURS;
  assert.equal((await change(admin, 'disable')).status, 200);
  assert.equal((await request(dashboard, { cookie: replacement })).status, 401);
  assert.equal((await saveDraft(replacement, { ...edit, expectedVersion: revision })).status, 401);
  assert.equal((await signIn('staff-editor', replacementPassword)).status, 401);
  assert.equal((await change(admin, 'enable')).status, 200);
  assert.equal((await request(dashboard, { cookie: replacement })).status, 401);
  const reenabled = session(await signIn('staff-editor', replacementPassword));
  assert.equal((await request('/api/staff/sign-out', { method: 'POST', cookie: reenabled })).status, 200);
  assert.equal((await request(dashboard, { cookie: reenabled })).status, 401);
  assert.equal((await request(dashboard, { cookie: admin })).status, 200);
  const adminToken = admin.split('=')[1];
  const persisted = database.prepare('SELECT token,expires FROM staff_sessions WHERE username=?').get('admin');
  assert.equal(persisted.token, digest(adminToken));
  assert.ok(persisted.expires > Date.now());
  t.mock.timers.setTime(persisted.expires + 1);
  assert.equal((await request(dashboard, { cookie: admin })).status, 401);
  assert.equal(outbound.mock.callCount(), 0);
});

test('local staff throttling, guest sessions and Firebase rollback remain isolated', async t => {
  const { database, env, outbound, request, signIn } = await fixture(t);
  const token = 'b'.repeat(43);
  const expiry = Date.now() + 60_000;
  database.prepare('INSERT INTO shares (id, token, salt, verifier, expires) VALUES (?, ?, ?, ?, ?)')
    .run('guest-share', 'guest-token', 'guest-salt', 'guest-verifier', expiry);
  database.prepare('INSERT INTO sessions (token, expires, share, revision) VALUES (?, ?, ?, ?)')
    .run(digest(token), expiry, 'guest-share', 1);
  const guest = 'kv_guest=' + token;
  assert.equal((await request('/api/guest/catalog', { cookie: guest })).status, 200);
  assert.equal((await request('/api/staff/dashboard', { cookie: guest })).status, 401);
  assert.equal((await request('/api/staff/accounts', { cookie: guest })).status, 401);

  const firebaseToken = 'c'.repeat(43);
  database.prepare('INSERT INTO firebase_staff_accounts (username, firebase_uid, email, role) VALUES (?, ?, ?, ?)')
    .run('firebase-admin', 'fixture-uid', 'fixture@example.test', 'administrator');
  database.prepare('INSERT INTO firebase_staff_sessions (token, username, revision, expires) VALUES (?, ?, ?, ?)')
    .run(digest(firebaseToken), 'firebase-admin', 1, expiry);
  env.FIREBASE_PROJECT_ID = 'rollback-test';
  env.FIREBASE_AUTH_API_KEY = 'unused-test-key';
  const firebase = 'kv_firebase_staff=' + firebaseToken;
  assert.equal((await request('/api/staff/accounts', { cookie: firebase })).status, 401);
  env.STAFF_AUTH_MODE = 'firebase';
  assert.equal((await request('/api/staff/accounts', { cookie: firebase })).status, 200);
  env.STAFF_AUTH_MODE = 'password';

  for (let attempt = 0; attempt <= 8; attempt++) {
    const response = await signIn('missing-' + attempt, editorPassword, {
      ip: 'shared-source', forwardedClient: 'spoofed-source-' + attempt
    });
    assert.equal(response.status, attempt < 8 ? 401 : 429);
  }
  for (let attempt = 0; attempt <= 8; attempt++) {
    const response = await signIn('missing-user', editorPassword, { ip: 'source-' + attempt });
    assert.equal(response.status, attempt < 8 ? 401 : 429);
  }
  const minute = Math.floor(Date.now() / 60000);
  const globalBucket = minute + ':' + digest('password-staff-global:all');
  database.prepare('UPDATE attempts SET count=32 WHERE bucket=?').run(globalBucket);
  const before = database.prepare('SELECT COUNT(*) AS count FROM attempts').get().count;
  assert.equal((await signIn('new-name', editorPassword, { ip: 'new-ip' })).status, 429);
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM attempts').get().count, before);
  assert.equal(outbound.mock.callCount(), 0);
});


test('opt-in UAC enforcement rejects direct scoped APIs and rechecks live role policy without changing credentials',async t=>{
 const {database,request,signIn}=await fixture(t,{uac:true});
 database.prepare('INSERT INTO staff_accounts(username,password_verifier,role) VALUES(?,?,?)').run('staff',hashStaffPassword(editorPassword),'editor');
 const cookie=session(await signIn('staff',editorPassword)),a='a'.repeat(32),b='b'.repeat(32),share='c'.repeat(32),tour=JSON.parse(await readFile(new URL('../cloudflare/sample.json',import.meta.url),'utf8'));
 for(const apartment of [a,b])database.prepare('INSERT INTO versions VALUES(?,?,?,?,?,?)').run(apartment,1,'Synthetic '+apartment[0],JSON.stringify(tour),'{}',Date.now()-1);
 database.prepare('INSERT INTO uac_policy VALUES(?,?,1,?,?)').run('user:staff',JSON.stringify({scope:{mode:'selected',apartments:[a]}}),'synthetic-admin',Date.now());
 let response=await request('/api/staff/dashboard',{cookie});assert.equal(response.status,200);assert.deepEqual((await response.json()).apartments.map(a=>a.id),[a]);
 for(const path of ['drafts/'+b,'tours/'+b+'/manifest','tours/'+b+'/thumbnail','tours/'+b+'/images/living','offline/'+b+'/manifest'])assert.equal((await request('/api/staff/'+path,{cookie})).status,403);
 assert.equal((await request('/api/staff/drafts/'+a,{cookie})).status,200);
 assert.equal((await request('/api/staff/apartments',{cookie,method:'POST',contentType:'text/plain',body:{replacement:b}})).status,415);
 database.prepare('INSERT INTO uac_policy VALUES(?,?,1,?,?)').run('role:staff',JSON.stringify({'apartment.view':false}),'synthetic-admin',Date.now());
 assert.equal((await request('/api/staff/drafts/'+a,{cookie})).status,403);
 database.prepare('UPDATE uac_policy SET value=? WHERE key=?').run(JSON.stringify({scope:{mode:'selected',apartments:[a]},overrides:{'apartment.view':'allow'}}),'user:staff');
 assert.equal((await request('/api/staff/drafts/'+a,{cookie})).status,200);assert.equal((await request('/api/staff/drafts/'+b,{cookie})).status,403);
 database.prepare('UPDATE uac_policy SET value=? WHERE key=?').run(JSON.stringify({scope:{mode:'selected',apartments:[a]},overrides:{'apartment.view':'allow','apartment.private.view':'deny','backup.import':'deny','image.upload':'deny'}}),'user:staff');
 assert.equal((await request('/api/staff/tours/'+a+'/manifest',{cookie})).status,403);
 assert.equal((await request('/api/staff/offline/'+a+'/manifest',{cookie})).status,403);
 assert.equal((await request('/api/staff/photos',{cookie,method:'POST',body:{}})).status,403);
 assert.equal((await request('/api/staff/apartments',{cookie,method:'POST',body:{purpose:'import',replacement:a,tour,photos:{},expectedVersion:1}})).status,403);
 assert.equal((await request('/api/staff/unknown-operation',{cookie,method:'POST',body:{}})).status,403);
 assert.equal((await request('/api/staff/accounts',{cookie})).status,403);
 assert.equal((await request('/api/staff/uac',{cookie})).status,403);
 assert.equal((await request('/api/staff/cleanup',{cookie,method:'POST',body:{}})).status,403);
 database.prepare('UPDATE staff_accounts SET disabled=1,revision=revision+1 WHERE username=?').run('staff');assert.equal((await request('/api/staff/dashboard',{cookie})).status,401);
});


test('UAC management API validates current Administrator sessions and returns no credential records',async t=>{
 const {database,request,signIn}=await fixture(t,{uac:true});database.prepare('INSERT INTO staff_accounts(username,password_verifier,role) VALUES(?,?,?)').run('admin',hashStaffPassword(adminPassword),'administrator');const cookie=session(await signIn('admin',adminPassword));
 let response=await request('/api/staff/uac',{cookie});assert.equal(response.status,200);const data=await response.json();assert.equal(data.roles.length,3);assert.ok(!JSON.stringify(data).includes('password_verifier'));
 const body={key:'role:staff',value:{'image.upload':false},expectedRevision:0};assert.equal((await request('/api/staff/uac',{cookie,method:'PUT',body})).status,200);assert.equal((await request('/api/staff/uac',{cookie,method:'PUT',body})).status,409);assert.equal(database.prepare('SELECT COUNT(*) n FROM access_history').get().n,1);
 assert.equal((await request('/api/staff/uac',{cookie,method:'PUT',body:{key:'role:staff',value:{'accounts.manage':true},expectedRevision:1}})).status,400);
 database.prepare('UPDATE staff_accounts SET revision=revision+1 WHERE username=?').run('admin');assert.equal((await request('/api/staff/uac',{cookie})).status,401);
});


test('UAC role assignment preserves credentials, revokes sessions and guards the final Administrator',async t=>{
 const {database,request,signIn}=await fixture(t,{uac:true});const verifier=hashStaffPassword(adminPassword);database.prepare('INSERT INTO staff_accounts(username,password_verifier,role) VALUES(?,?,?)').run('admin',verifier,'administrator');const cookie=session(await signIn('admin',adminPassword));
 assert.equal((await request('/api/staff/uac',{cookie,method:'PATCH',body:{username:'admin',role:'staff',expectedRevision:2}})).status,409);
 database.prepare('INSERT INTO staff_accounts(username,password_verifier,role) VALUES(?,?,?)').run('second',verifier,'administrator');
 assert.equal((await request('/api/staff/uac',{cookie,method:'PATCH',body:{username:'second',role:'client',expectedRevision:1}})).status,400);
 assert.equal((await request('/api/staff/uac',{cookie,method:'PATCH',body:{username:'second',role:'staff',expectedRevision:1}})).status,200);assert.equal(database.prepare('SELECT password_verifier FROM staff_accounts WHERE username=?').get('second').password_verifier,verifier);assert.equal(database.prepare('SELECT role FROM staff_accounts WHERE username=?').get('second').role,'editor');
 assert.equal((await request('/api/staff/uac',{cookie,method:'PATCH',body:{username:'admin',role:'staff',expectedRevision:2}})).status,409);
 assert.ok(database.prepare('SELECT * FROM access_history WHERE target=?').get('role:second'));
});
test('signed-out distribution pages redirect to secure login while their APIs stay private',async t=>{
 const {env,request}=await fixture(t,{uac:true});env.DIAGNOSTICS_ENABLED='1';for(const path of ['/staff/migration','/staff/help','/staff/diagnostics']){const r=await request(path);assert.equal(r.status,303,path);assert.equal(r.headers.get('Location'),'/staff');}assert.equal((await request('/api/staff/diagnostics')).status,401);assert.equal((await request('/api/staff/version')).status,401);
});
test('incomplete upgrade ledgers block writes with a specific safe diagnostic',async t=>{
 const {database,env,request,signIn}=await fixture(t,{uac:true});env.SCHEMA_REQUIRED='4';env.DIAGNOSTICS_ENABLED='1';database.prepare('INSERT INTO staff_accounts(username,password_verifier,role) VALUES(?,?,?)').run('admin',hashStaffPassword(adminPassword),'administrator');const cookie=session(await signIn('admin',adminPassword));database.exec('DELETE FROM app_migrations WHERE version=2');const blocked=await request('/api/staff/apartments',{cookie,method:'POST',body:{tour:blankApartment(),photos:{}}});assert.equal(blocked.status,503);assert.equal(blocked.headers.get('X-Error-Code'),'SCHEMA_UPGRADE_REQUIRED');assert.equal(database.prepare('SELECT COUNT(*) n FROM versions').get().n,0);assert.equal((await request('/api/staff/dashboard',{cookie})).status,200);database.exec('INSERT INTO app_migrations VALUES(2,0)');assert.equal((await request('/api/staff/apartments',{cookie,method:'POST',body:{tour:blankApartment(),photos:{}}})).status,201);
});
test('UAC staff activity logging excludes passwords and cookies and preserves anonymous login-only entry',async t=>{
 const {database,request,signIn}=await fixture(t,{uac:true});database.prepare('INSERT INTO staff_accounts(username,password_verifier,role) VALUES(?,?,?)').run('admin',hashStaffPassword(adminPassword),'administrator');const cookie=session(await signIn('admin',adminPassword));
 const response=await request('/api/staff/apartments',{cookie,method:'POST',body:{tour:blankApartment(),photos:{}}});assert.equal(response.status,201);const created=await response.json();assert.ok(database.prepare('SELECT * FROM activity_history WHERE action=? AND resource=?').get('apartment.save',created.id));const audit=JSON.stringify(database.prepare('SELECT * FROM activity_history').all());assert.ok(!audit.includes(adminPassword)&&!audit.includes(cookie));assert.ok(database.prepare('SELECT last_login FROM staff_login_history WHERE username=?').get('admin'));
 assert.equal((await request('/api/staff/me',{cookie})).status,200);assert.equal((await request('/client')).status,404);assert.equal((await request('/api/public/apartments')).status,404);assert.equal((await request('/staff/uac',{cookie:''})).status,401);
});

test('authorized Gallery cleanup retains live and archived photos, tombstones and young uploads',async t=>{
 const {database,env,request,signIn}=await fixture(t,{uac:true});
 database.prepare('INSERT INTO staff_accounts(username,password_verifier,role) VALUES(?,?,?)').run('owner',hashStaffPassword(adminPassword),'administrator');
 const cookie=session(await signIn('owner',adminPassword));
 const day=86400000,now=Date.now(),removed=[];
 env.PHOTOS={delete:async id=>removed.push(id)};
 for(const [id,age] of [['fresh',0],['orphan',2],['live',2],['archived',2],['old',2]]){
   database.prepare('INSERT INTO photos VALUES(?,10,1)').run(id);
   database.prepare('INSERT INTO photo_age VALUES(?,?)').run(id,now-age*day);
 }
 for(const [apt,photo,state] of [['a','live',0],['b','archived',3],['c','old',2]]){
   database.prepare('INSERT INTO versions VALUES(?,1,?, ?,?,0)').run(apt,'Test','{}',JSON.stringify({room:photo}));
   if(state)database.prepare('INSERT INTO apartment_visibility VALUES(?,?)').run(apt,state);
 }
 const cleanup=async()=>{const r=await request('/api/staff/cleanup',{method:'POST',cookie});assert.equal(r.status,200);return r.json();};
 assert.deepEqual(await cleanup(),{versions:1,photos:2});
 assert.deepEqual(removed.sort(),['old','orphan']);
 assert.equal(database.prepare("SELECT state FROM apartment_visibility WHERE apartment='c'").get().state,2);
 assert.deepEqual(await cleanup(),{versions:0,photos:0});
 t.mock.timers.setTime(now+day+1);
 const freshCookie=session(await signIn('owner',adminPassword));
 assert.equal((await request('/api/staff/cleanup',{method:'POST',cookie:freshCookie})).status,200);
 assert.deepEqual(removed,['old','orphan','fresh']);
});

async function secured(t){
 const f=await fixture(t,{uac:true}),{database,signIn,request}=f;
 database.prepare('INSERT INTO staff_accounts(username,password_verifier,role) VALUES(?,?,?)').run('owner',hashStaffPassword(adminPassword),'administrator');
 const cookie=session(await signIn('owner',adminPassword));
 const admin=(url,method='GET',body)=>request('/api/staff/'+url,{cookie,method,body});
 const save=(key,value,expectedRevision=0)=>admin('uac','PUT',{key,value,expectedRevision});
 return {...f,admin,save};
}

test('both sessions lose every online read and write on reset, disable and permanent removal',async t=>{
 const {database,request,signIn,admin,save}=await secured(t);
 const username='worker',a='f'.repeat(32);
 session(await finishPassword(request,username,await admin('accounts','POST',{username,role:'editor'}),editorPassword));
 const change=(action,password)=>admin('accounts','PATCH',{username,action,password});
 assert.equal((await change('retire')).status,409);
 assert.equal((await save('user:worker',{overrides:{'offline.download':'allow','backup.export':'allow'},scope:{mode:'all',apartments:[]}})).status,200);
 const sessions=async password=>Promise.all([1,2].map(async n=>session(await signIn(username,password,'device'+n))));
 const blocked=async cookies=>{
  for(const cookie of cookies){
   for(const p of ['me','dashboard','uploads','drafts/'+a,'tours/'+a+'/manifest','tours/'+a+'/thumbnail','tours/'+a+'/images/living','offline','offline/'+a+'/manifest','offline/'+a+'/images/living']){
    assert.equal((await request('/api/staff/'+p,{cookie})).status,401,p);
   }
   for(const p of ['apartments','photos','cleanup'])assert.equal((await request('/api/staff/'+p,{cookie,method:'POST',body:{}})).status,401);
  }
 };
 const first=await sessions(editorPassword);
 session(await finishPassword(request,username,await change('reset'),replacementPassword));
 await blocked(first);
 const second=await sessions(replacementPassword);
 assert.equal((await change('disable')).status,200);
 await blocked(second);
 assert.equal((await change('enable')).status,200);
 await blocked(second);
 const third=await sessions(replacementPassword);
 assert.equal((await change('disable')).status,200);
 assert.equal((await change('retire')).status,200);
 await blocked(third);
 assert.equal((await change('enable')).status,409);
 assert.equal((await change('reset')).status,409);
 assert.equal((await admin('accounts','POST',{username,role:'editor'})).status,409);
 assert.equal(database.prepare("SELECT count(*) n FROM staff_sessions WHERE username='worker'").get().n,0);
 assert.equal(database.prepare("SELECT password_verifier FROM staff_accounts WHERE username='worker'").get().password_verifier,'');
 for(const action of ['reset','disable','enable','retire'])assert.ok(database.prepare("SELECT 1 FROM activity_history WHERE actor='owner' AND resource='worker' AND status=200 AND action=?").get('staff.accounts.'+action));
});

test('policy changes deny all offline routes and invalidate older download grants',async t=>{
 const {admin,save,database}=await secured(t),a='a'.repeat(32);
 const tour=JSON.parse(await readFile(new URL('../cloudflare/sample.json',import.meta.url)));
 database.prepare('INSERT INTO versions VALUES(?,1,?,?,?,0)').run(a,tour.title,JSON.stringify(tour),'{}');
 const manifest='offline/'+a+'/manifest';
 const original=await (await admin(manifest)).json();
 assert.equal((await save('site:offline',{hours:25})).status,400);
 assert.equal((await save('site:offline',{hours:1})).status,200);
 const limited=await (await admin(manifest)).json();
 assert.notEqual(original.policyStamp,limited.policyStamp);
 assert.equal(limited.expires,Date.now()+3600000);
 assert.equal((await save('site:offline',{hours:0},1)).status,200);
 for(const url of ['offline',manifest,'offline/'+a+'/images/living?revision=1'])assert.equal((await admin(url)).status,403);
 assert.equal((await save('site:offline',{hours:24},1)).status,409);
 assert.equal((await admin('offline')).status,403);
});

test('removal, hold, shared photo, replaced revision, grace, interrupted KV deletion and retry',async t=>{
 const {admin,save,database:d,env}=await secured(t),a='a'.repeat(32),b='b'.repeat(32),day=86400000;
 const media=new Set(['shared','previous','young','removed']);
 for(const photo of media){
  d.prepare('INSERT INTO photos VALUES(?,50,1)').run(photo);
  d.prepare('INSERT INTO photo_age VALUES(?,?)').run(photo,Date.now()-day*(photo==='young'?2:5));
  d.prepare("INSERT INTO photo_ownership VALUES(?,'owner')").run(photo);
 }
 const version=(id,seq,images)=>d.prepare('INSERT INTO versions VALUES(?,?,?, ?,?,?)').run(id,seq,'Synthetic','{}',JSON.stringify(images),Number.MAX_SAFE_INTEGER);
 version(a,1,{a:'removed',b:'shared'});version(b,1,{a:'previous'});version(b,2,{a:'shared'});
 const remove=()=>admin('apartments/'+a,'PATCH',{action:'remove',expectedVersion:1});
 const clean=()=>admin('cleanup','POST',{}),report=async()=>(await admin('cleanup')).json();
 assert.equal((await save('site:retention',{hold:true,days:3})).status,200);
 assert.equal((await remove()).status,409);assert.equal((await clean()).status,409);
 assert.equal((await save('site:retention',{hold:false,days:3},1)).status,200);
 assert.equal((await remove()).status,200);
 assert.equal((await admin('drafts/'+a)).status,404);
 assert.equal((await admin('tours/'+a+'/manifest')).status,404);
 assert.equal((await admin('offline/'+a+'/manifest')).status,404);
 assert.equal((await report()).removed[0].pending,1);
 let lost=true;
 env.PHOTOS={delete:async id=>{media.delete(id);if(lost){lost=false;throw Error('lost response');}}};
 assert.equal((await clean()).status,503);
 assert.equal((await report()).eligible,2);
 assert.equal((await clean()).status,200);
 assert.deepEqual([...media],['shared','young']);
 const result=await report();
 assert.equal(result.pending,0);assert.equal(result.removed[0].pending,0);
 assert.equal(result.unused,1);assert.equal(result.eligible,0);
 assert.equal(d.prepare('SELECT count(*) n FROM photo_ownership').get().n,1);
 assert.equal(d.prepare("SELECT count(*) n FROM activity_history WHERE action='storage.cleanup' AND status=503").get().n,1);
 assert.deepEqual(await (await clean()).json(),{versions:0,photos:0});
});

test('an upload receipt cannot restore access to a removed or reassigned tour',async t=>{
 const {database:d,admin,save,request,signIn}=await secured(t),a='a'.repeat(32);
 const tour=JSON.parse(await readFile(new URL('../cloudflare/sample.json',import.meta.url)));
 const photos=Object.fromEntries(tour.rooms.map((r,i)=>[r.id,String(i+1).repeat(32)]));
 session(await finishPassword(request,'staff',await admin('accounts','POST',{username:'staff',role:'editor'}),editorPassword));
 await save('user:staff',{overrides:{'apartment.create':'allow'},scope:{mode:'selected',apartments:[]}});
 const cookie=session(await signIn('staff',editorPassword));
 for(const photo of Object.values(photos)){
  d.prepare('INSERT INTO photos VALUES(?,50,1)').run(photo);
  d.prepare("INSERT INTO photo_ownership VALUES(?,'staff')").run(photo);
 }
 d.prepare('INSERT INTO versions VALUES(?,1,?,?,?,0)').run(a,tour.title,JSON.stringify(tour),JSON.stringify(photos));
 const reuse=()=>request('/api/staff/apartments',{method:'POST',cookie,body:{tour,photos}});
 assert.equal((await reuse()).status,403);
 await admin('apartments/'+a,'PATCH',{action:'remove',expectedVersion:1});
 assert.equal((await reuse()).status,403);
 assert.equal((await admin('cleanup','POST',{})).status,200);
 assert.equal((await reuse()).status,403);
});

test('archive, private restore and removal deny a previously authorized guest and retain unrelated tours',async t=>{
 const {admin,request,database:d}=await secured(t),id='a'.repeat(32),b='b'.repeat(32),share='1'.repeat(32);
 const tour=JSON.parse(await readFile(new URL('../cloudflare/sample.json',import.meta.url)));
 for(const apt of [id,b])d.prepare("INSERT INTO versions VALUES(?,1,?,?,?,0)").run(apt,tour.title,JSON.stringify(tour),'{}');
 const token='z'.repeat(43),cookie='kv_guest='+token;
 d.prepare("INSERT INTO shares VALUES(?,?,?,?,?,1,NULL)").run(share,'token','salt','verifier',Date.now()+3600000);
 d.prepare("INSERT INTO sessions VALUES(?,?,?,1)").run(digest(token),Date.now()+3600000,share);
 for(const apt of [id,b])d.prepare('INSERT INTO permissions VALUES(?,?)').run(share,apt);
 const list=async()=>{const r=await request('/api/guest/catalog',{cookie});assert.equal(r.status,200);return (await r.json()).map(x=>x.id).sort();};
 assert.deepEqual(await list(),[id,b]);
 for(const action of ['archive','restore','remove']){
  assert.equal((await admin('apartments/'+id,'PATCH',{action,expectedVersion:1})).status,200);
  assert.deepEqual(await list(),[b]);
  for(const p of ['manifest','thumbnail','images/living'])assert.equal((await request('/api/guest/tours/'+id+'/'+p,{cookie})).status,404);
  if(action==='archive')assert.equal((await admin('offline/'+id+'/manifest')).status,404);
 }
 assert.equal((await admin('cleanup','POST',{})).status,200);
 assert.equal((await admin('tours/'+id+'/thumbnail')).status,404);
 assert.deepEqual(await list(),[b]);
});

for (const role of ['administrator','editor']) {
  test(role+' onboarding issues no session until a confirmed private password, even on retry',async t=>{
    const {admin,request,database,signIn,env}=await secured(t);
    env.DIAGNOSTICS_ENABLED='1';
    const username='new-'+role;
    const issued=await admin('accounts','POST',{username,role});
    assert.equal(issued.status,201);
    const {temporaryPassword:temp,expires}=await issued.clone().json();
    assert.equal(expires,Date.now()+86400000);
    assert.ok(/^[A-Z2-9-]{35}$/.test(temp));
    const list=await (await admin('accounts')).json();
    assert.equal(list.accounts.find(a=>a.username===username).pending,1);
    assert.ok(!JSON.stringify(list).includes(temp));
    if(role==='administrator'){
      const demote=await admin('uac','PATCH',{username:'owner',role:'staff',expectedRevision:2});
      assert.equal(demote.status,409,'pending Administrator cannot guard the sole active login');
    }
    for(let i=0;i<2;i++){
      const start=await signIn(username,temp);
      assert.equal(start.status,202);
      assert.equal(start.headers.get('Set-Cookie'),null);
      assert.deepEqual(await start.json(),{changeRequired:true});
    }
    assert.equal(database.prepare('SELECT count(*) n FROM staff_sessions WHERE username=?').get(username).n,0);
    assert.equal(database.prepare('SELECT count(*) n FROM staff_login_history WHERE username=?').get(username).n,0);
    for(const path of ['dashboard','me','accounts','offline','uac']){
      assert.equal((await request('/api/staff/'+path)).status,401);
    }
    const finish=(pw,confirm=pw)=>finishPassword(request,username,issued.clone(),pw,confirm);
    assert.equal((await finish(temp)).status,400);
    assert.equal((await finish('short')).status,400);
    assert.equal((await finish(editorPassword,'other')).status,400);
    // A failed session write must roll the credential change back as well.
    database.exec("CREATE TRIGGER interrupt BEFORE INSERT ON staff_sessions BEGIN SELECT RAISE(ABORT,'synthetic interruption'); END");
    const interrupted=await finish(editorPassword);
    assert.equal(interrupted.status,500);
    database.exec('DROP TRIGGER interrupt');
    t.mock.timers.tick(60000);
    const two=await Promise.all([finish(editorPassword),finish(editorPassword)]);
    assert.equal(two.filter(r=>r.status===200).length,1);
    assert.ok([401,409].includes(two.find(r=>r.status!==200).status));
    const cookie=session(two.find(r=>r.status===200));
    assert.equal((await request('/api/staff/accounts',{cookie})).status,role==='administrator'?200:403);
    assert.equal((await signIn(username,temp)).status,401);
    const second=session(await signIn(username,editorPassword));
    const change=(password,extra={})=>request('/api/staff/change-password',{cookie,method:'POST',
      body:{password,newPassword:replacementPassword,confirmation:replacementPassword,...extra}});
    assert.equal((await change('Incorrect old password')).status,401);
    assert.equal((await change(editorPassword,{username:'owner'})).status,400);
    assert.equal((await change(editorPassword,{confirmation:'different'})).status,400);
    assert.equal((await change(editorPassword,{newPassword:temp,confirmation:temp})).status,400);
    t.mock.timers.tick(60000);
    const fresh=session(await change(editorPassword));
    for(const old of [cookie,second])assert.equal((await request('/api/staff/me',{cookie:old})).status,401);
    assert.equal((await request('/api/staff/me',{cookie:fresh})).status,200);
    assert.equal((await signIn(username,editorPassword)).status,401);
    assert.ok(database.prepare("SELECT 1 FROM activity_history WHERE action='staff.password-change' AND actor=? AND status=200").get(username));
    for(const table of ['activity_history','diagnostic_operations','staff_accounts','staff_sessions']){
      const dump=JSON.stringify(database.prepare('SELECT * FROM '+table).all());
      for(const value of [temp,editorPassword,replacementPassword])assert.ok(!dump.includes(value),table);
    }
    t.mock.timers.tick(400*86400000);
    session(await signIn(username,replacementPassword));
    session(await signIn('owner',adminPassword));
  });

  test(role+' temporary passwords expire at 24 hours, including replacements, and never enable disabled accounts',async t=>{
    const {admin,signIn,request,database}=await secured(t);
    const username='reset-'+role;
    const issued=await admin('accounts','POST',{username,role});
    const {temporaryPassword:temp,expires}=await issued.clone().json();
    t.mock.timers.setTime(expires-1);
    assert.equal((await signIn(username,temp)).status,202);
    t.mock.timers.tick(1);
    const late=await finishPassword(request,username,issued,editorPassword);
    assert.equal(late.status,401);
    assert.match((await late.json()).error,/expired.*Administrator/);
    const owner=session(await signIn('owner',adminPassword));
    const change=action=>request('/api/staff/accounts',{cookie:owner,method:'PATCH',body:{username,action}});
    const reset=await change('reset');
    const first=session(await finishPassword(request,username,reset,editorPassword));
    const second=session(await signIn(username,editorPassword));
    const pending=await change('reset');
    for(const cookie of [first,second])assert.equal((await request('/api/staff/me',{cookie})).status,401);
    assert.equal((await signIn(username,editorPassword)).status,401);
    const oldTemp=(await pending.clone().json()).temporaryPassword;
    assert.equal((await signIn(username,oldTemp)).status,202);
    assert.equal((await change('disable')).status,200);
    const next=await change('reset');
    const latest=await next.clone().json();
    assert.ok(latest.temporaryPassword!==oldTemp);
    assert.equal((await signIn(username,latest.temporaryPassword)).status,401);
    assert.equal((await change('enable')).status,200);
    t.mock.timers.tick(60000);
    assert.equal((await finishPassword(request,username,pending,editorPassword)).status,401);
    t.mock.timers.setTime(latest.expires);
    assert.equal((await finishPassword(request,username,next,editorPassword)).status,401);
    assert.equal(database.prepare('SELECT role FROM staff_accounts WHERE username=?').get(username).role,role);
  });
}

test('reset handoffs, stale clients and session credentials cannot bypass the password rules',async t=>{
  const {admin,request,signIn,database,passwordWork}=await secured(t);
  const username='teammate';
  const issued=await admin('accounts','POST',{username,role:'editor'});
  const temp=(await issued.clone().json()).temporaryPassword;
  const patch=action=>admin('accounts','PATCH',{username,action});
  assert.equal((await patch('disable')).status,200);
  assert.equal((await patch('enable')).status,200);
  assert.equal((await signIn(username,temp)).status,401);
  assert.equal((await admin('accounts','PATCH',{username,action:'reset',password:editorPassword})).status,400);
  const next=await patch('reset');
  const cookie=session(await finishPassword(request,username,next,editorPassword));
  const change='/api/staff/change-password';
  const body={password:editorPassword,newPassword:replacementPassword,confirmation:replacementPassword};
  const method='POST';
  assert.equal((await request(change,{method,body})).status,401);
  assert.equal((await request(change,{method,body,cookie,requestOrigin:'https://another.test'})).status,403);
  assert.equal((await request('/api/staff/sign-in',{method,body:{...body,username}})).status,409);
  const bucket=Math.floor(Date.now()/60000)+':'+digest('password-staff-global:all');
  database.prepare('UPDATE attempts SET count=31 WHERE bucket=?').run(bucket);
  const before=passwordWork.length;
  assert.equal((await request(change,{method,body,cookie})).status,429);
  assert.equal((await patch('reset')).status,429);
  assert.deepEqual(passwordWork.slice(before),['/verify']);
  assert.equal((await request('/api/staff/me',{cookie})).status,200);
  t.mock.timers.tick(60000);
  const pending=await patch('reset');
  const untrusted=(await pending.clone().json()).temporaryPassword;
  const missingConfirm=await request('/api/staff/sign-in',{method,body:{username,password:untrusted,newPassword:replacementPassword}});
  assert.equal(missingConfirm.status,400);
  assert.equal((await request('/api/staff/me',{cookie})).status,401);
  session(await finishPassword(request,username,pending,replacementPassword));
});

// End-to-end tests below use raw requests, without the existing fixtures'
// automatic sign-in helper. Never print a seed, ticket, code or credential.
async function challengeTest(t) {
  const f=await fixture(t,{uac:true});
  const {database,raw}=f;
  database.prepare("INSERT INTO staff_accounts(username,password_verifier,role) VALUES('owner',?,'administrator')").run(hashStaffPassword(adminPassword));
  const post=(body,cookie='',path='sign-in')=>raw('/api/staff/'+path,{method:'POST',body,cookie});
  const begin=async(body={username:'owner',password:adminPassword})=>{
    const r=await post(body);
    assert.equal(r.status,202);assert.ok(!r.headers.get('set-cookie'));
    const result=await r.json();assert.ok(result.ticket);
    return result;
  };
  const verify=(t,code,cookie)=>post({ticket:t.ticket,code},cookie);
  const start=await begin();
  assert.equal(start.setup.length,32);
  const reply=await verify(start,appCode(start.setup));
  const cookie=session(reply);
  const receipt=await reply.json();
  assert.equal(receipt.issued.length,8);
  assert.equal(new Set(receipt.issued).size,8);
  assert.ok(receipt.suggestAdmin);
  const settings=(body,c=cookie)=>post(body,c,'mfa');
  const manage=(body,c=cookie)=>raw('/api/staff/accounts',{method:'PATCH',body,cookie:c});
  return {...f,begin,verify,post,start,cookie,receipt,settings,manage};
}
test('RFC 6238 SHA-1 test vector, truncation and independent app compatibility',async()=>{
  const {totp}=await import('../cloudflare/staff-mfa.mjs');
  const seed=Buffer.from('12345678901234567890');
  for(const [time,value] of [[59,'287082'],[1111111109,'081804'],[1234567890,'005924'],[20000000000,'353130']])
    assert.equal(totp(seed,Math.floor(time/30)),value);
});
test('MFA password-only session refusal, replay, expired challenges, rate limits and secret isolation',async t=>{
  const {database,verify,begin,start,receipt,cookie,settings}=await challengeTest(t);
  assert.throws(()=>database.exec("INSERT INTO staff_sessions SELECT 'legacy',username,revision,1 FROM staff_accounts"),/Second step/);
  const pending=await begin();
  assert.ok(!pending.setup);
  assert.equal((await verify(pending,appCode(start.setup))).status,400);
  for(let i=0;i<6;i++)assert.equal((await verify(pending,'bad')).status,400);
  assert.equal((await verify(pending,'bad')).status,429);
  t.mock.timers.tick(300001);
  assert.equal((await verify(pending,appCode(start.setup))).status,409);
  const fresh=await begin();
  const signed=await verify(fresh,appCode(start.setup,-1));
  session(signed);
  assert.equal((await verify(fresh,appCode(start.setup))).status,409);
  assert.equal((await settings({action:'batch',password:'Wrong password typed',code:appCode(start.setup)})).status,400);
  assert.equal((await settings({action:'batch',password:adminPassword,code:'bad'})).status,400);
  for(const name of ['staff_accounts','staff_factors','factor_sessions','factor_tickets','staff_sessions','activity_history','attempts']){
    const dump=JSON.stringify(database.prepare('SELECT * FROM '+name).all());
    for(const value of [start.setup,adminPassword,...receipt.issued,fresh.ticket,cookie])assert.ok(!dump.includes(value),name);
  }
});
test('concurrent emergency proofs, transaction rollback, later refill and replacement phone',async t=>{
  const {database,raw,verify,begin,receipt,cookie,settings,start}=await challengeTest(t);
  const a=await begin(),b=await begin(),code=receipt.issued[0];
  database.exec("CREATE TRIGGER interrupt BEFORE INSERT ON staff_sessions BEGIN SELECT RAISE(ABORT,'synthetic interruption'); END");
  assert.equal((await verify(a,code)).status,500);
  database.exec('DROP TRIGGER interrupt');
  const race=await Promise.all([verify(a,code),verify(b,code)]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const winner=race.find(r=>r.ok),current=session(winner),{remaining,refill}=await winner.json();
  assert.equal(remaining,7);
  assert.equal((await raw('/api/staff/me',{cookie})).status,401);
  assert.equal((await verify(await begin(),code)).status,400);
  const pair=await Promise.all([settings({action:'add',refill},current),settings({action:'add',refill},current)]);
  assert.deepEqual(pair.map(r=>r.status).sort(),[200,409]);
  const next=await pair.find(r=>r.ok).json();
  assert.equal(next.issued.length,1);assert.equal(next.remaining,8);
  t.mock.timers.tick(60000);
  const recovery=await verify(await begin(),receipt.issued[1]);
  const login=session(recovery);
  assert.equal((await recovery.json()).remaining,7);
  const later=await settings({action:'add',password:adminPassword,code:appCode(start.setup)},login);
  assert.equal(later.status,200);
  t.mock.timers.tick(30000);
  const sw=await settings({action:'replace',password:adminPassword,code:appCode(start.setup)},login);
  assert.equal(sw.status,202);
  const ticket=await sw.json();
  assert.equal((await verify(ticket,appCode(ticket.setup))).status,409);
  assert.equal((await raw('/api/staff/me',{cookie:login})).status,200);
  const finished=await verify(ticket,appCode(ticket.setup),login);
  const updated=session(finished);
  const replacement=await finished.json();
  assert.equal(replacement.issued.length,8);
  assert.equal((await raw('/api/staff/me',{cookie:login})).status,401);
  assert.equal((await verify(await begin(),next.issued[0])).status,400);
  t.mock.timers.tick(60000);
  const reset=await settings({action:'batch',password:adminPassword,code:appCode(ticket.setup)},updated);
  assert.equal(reset.status,200);
  assert.equal((await verify(await begin(),replacement.issued[0])).status,400);
  session(await verify(await begin(),(await reset.json()).issued[0]));
});
test('agency policy, lost device verification, preserved password-only reset factors and restart',async t=>{
  const {database,signIn,raw,begin,start,manage,verify,post}=await challengeTest(t);
  database.prepare("INSERT INTO staff_accounts(username,password_verifier,role) VALUES('staff',?,'editor')").run(hashStaffPassword(editorPassword));
  const old=session(await signIn('staff',editorPassword));
  const policy={action:'policy',required:true,code:appCode(start.setup)};
  assert.equal((await manage(policy,old)).status,403);
  assert.equal((await manage(policy)).status,400);
  t.mock.timers.tick(30000);
  assert.equal((await manage({...policy,code:appCode(start.setup)})).status,200);
  assert.equal((await raw('/api/staff/me',{cookie:old})).status,401);
  const login={username:'staff',password:editorPassword};
  const abandoned=await begin(login);
  t.mock.timers.tick(301000);
  assert.equal((await verify(abandoned,appCode(abandoned.setup))).status,409);
  const proper=await begin(login);
  const enrolled=await verify(proper,appCode(proper.setup));
  const staff=session(enrolled);
  const passwordOnly=await manage({action:'reset',username:'staff'});
  const change={...login,password:(await passwordOnly.json()).temporaryPassword,newPassword:replacementPassword,confirmation:replacementPassword};
  const prompt=await begin(change);
  assert.ok(!prompt.setup);
  assert.equal((await raw('/api/staff/me',{cookie:staff})).status,401);
  const reset={action:'reset-device',username:'staff',code:appCode(start.setup)};
  assert.equal((await manage(reset)).status,400);
  assert.equal((await manage({...reset,verified:true,code:'bad'})).status,400);
  const issued=await manage({...reset,verified:true});
  assert.equal(issued.status,200);
  assert.equal((await verify(prompt,(await enrolled.json()).issued[0])).status,409);
  const newLogin={...change,password:(await issued.json()).temporaryPassword};
  const restarted=await begin(newLogin);
  assert.ok(restarted.setup);
  const disable=await manage({action:'disable',username:'staff'});
  assert.equal(disable.status,200);
  assert.equal((await verify(restarted,appCode(restarted.setup))).status,409);
  assert.equal((await post(newLogin)).status,401);
  t.mock.timers.tick(60000);
  const disabledReset=await manage({...reset,verified:true,code:appCode(start.setup)});
  assert.equal(disabledReset.status,200);
  const after={...change,password:(await disabledReset.json()).temporaryPassword};
  assert.equal((await post(after)).status,401);
  assert.equal((await manage({action:'enable',username:'staff'})).status,200);
  const ready=await begin(after);
  session(await verify(ready,appCode(ready.setup)));
});

test('optional Staff enrollment, device-loss grant and policy removal never grant a password-only downgrade',async t=>{
  const {database,signIn,verify,begin,settings,manage,start,raw}=await challengeTest(t);
  database.prepare("INSERT INTO staff_accounts(username,password_verifier,role) VALUES('staff',?,'editor')").run(hashStaffPassword(editorPassword));
  const existing=session(await signIn('staff',editorPassword));
  const pending=await settings({action:'enroll',password:editorPassword},existing);
  const ticket=await pending.json();
  const receipt=await verify(ticket,appCode(ticket.setup),existing);
  session(receipt);
  const spare=(await receipt.json()).issued;
  assert.equal((await raw('/api/staff/me',{cookie:existing})).status,401);
  const staff=()=>begin({username:'staff',password:editorPassword});
  t.mock.timers.tick(30000);
  assert.equal((await manage({action:'policy',required:false,code:appCode(start.setup)})).status,200);
  const used=await verify(await staff(),spare[0]);
  const first=session(used),recovery=await used.json();
  assert.equal((await settings({action:'replace',refill:recovery.refill})).status,409);
  const proceed=await settings({action:'replace',refill:recovery.refill},first);
  assert.equal(proceed.status,202);
  const switchTicket=await proceed.json();
  const finished=await verify(switchTicket,appCode(switchTicket.setup),first);
  session(finished);
  assert.equal((await verify(await staff(),spare[1])).status,400);
  const late=await verify(await staff(),(await finished.json()).issued[0]);
  t.mock.timers.tick(300001);
  assert.equal((await settings({action:'add',refill:(await late.json()).refill},session(late))).status,409);
});

test('sole Administrator operator handoff expires, ends sessions and requires a fresh factor',async t=>{
  const {database,raw,post,cookie,verify,start}=await challengeTest(t);
  const {spawnSync}=await import('node:child_process');
  const {fileURLToPath}=await import('node:url');
  const tool=fileURLToPath(new URL('../cloudflare/bootstrap-password-admin.mjs',import.meta.url));
  const cmd=spawnSync(process.execPath,[tool,'owner','--recover'],{input:replacementPassword,encoding:'utf8'});
  assert.equal(cmd.status,0);
  database.exec(cmd.stdout);
  assert.equal((await raw('/api/staff/me',{cookie})).status,401);
  const input={username:'owner',password:replacementPassword};
  const expiry=+database.prepare("SELECT password_verifier FROM staff_accounts").get().password_verifier.split('$')[1];
  t.mock.timers.setTime(expiry-60000);
  assert.ok((await (await post(input)).json()).changeRequired);
  const details={...input,newPassword:editorPassword,confirmation:editorPassword};
  const interrupted=await (await post(details)).json();
  assert.ok(interrupted.setup&&interrupted.setup!==start.setup);
  t.mock.timers.tick(60001);
  assert.equal((await verify(interrupted,appCode(interrupted.setup))).status,409);
  assert.equal((await post(input)).status,401);
  assert.equal(database.prepare('SELECT COUNT(*) n FROM staff_factors').get().n,0);
});

if(process.env.LT360_MFA_BENCH==='1')test('synthetic MFA process benchmark',async t=>{
  const before=process.resourceUsage().maxRSS;
  const {begin,verify,start}=await challengeTest(t);
  const samples={password:[],proof:[]};
  for(let i=0;i<24;i++){
    t.mock.timers.tick(60000);
    const at=process.cpuUsage();
    const ticket=await begin();
    const diff=process.cpuUsage(at);
    samples.password.push((diff.user+diff.system)/1000);
    const app=appCode(start.setup);
    const now=process.cpuUsage();
    session(await verify(ticket,app));
    const spent=process.cpuUsage(now);
    samples.proof.push((spent.user+spent.system)/1000);
  }
  for(const [stage,data] of Object.entries(samples)){
    data.sort((a,b)=>a-b);
    console.log(stage,'CPU ms n/p50/p95/max',data.length,data[11],data[22],data[23]);
  }
  console.log('max RSS KiB before/after',before,process.resourceUsage().maxRSS);
});
