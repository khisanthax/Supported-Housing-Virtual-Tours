import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {cleanDraft,packTour,unpackTour} from '../dist/tour-package.js';
import {cleanJpeg} from '../dist/photo-privacy.js';
import {decryptBackup,encryptBackup} from '../dist/encrypted-backup.js';
const read=name=>readFile(new URL(name,import.meta.url));
test('legacy imports and new encrypted exports drop hidden identifiers and retain navigation',async()=>{
 const tour=JSON.parse(await read('../cloudflare/sample.json'));
 tour.ownerEmail='private-marker';tour.rooms[0].links[0].staffNote='private-marker';
 const images=new Map();for(const room of tour.rooms){
   const jpeg=await read('../cloudflare/sample-images/'+room.id+'.jpg'),label=Buffer.from('private-marker');
   images.set(room.id,new Blob([jpeg.subarray(0,2),Buffer.from([255,225,0,label.length+2]),label,jpeg.subarray(2)],{type:'image/jpeg'}));
 }
 const source={tour,images},clean=await cleanDraft(source);
 for(const result of [await unpackTour(packTour(source)),await decryptBackup(await encryptBackup(source,'Synthetic test backup password'),'Synthetic test backup password')]){
   assert.deepEqual(result.tour,clean.tour);assert.ok(!JSON.stringify(result.tour).includes('private-marker'));
   for(const [id,img] of result.images){const buf=Buffer.from(await img.arrayBuffer());assert.ok(!buf.includes('private-marker'));assert.deepEqual(buf,Buffer.from(cleanJpeg(new Uint8Array(await images.get(id).arrayBuffer()))));}
 }
});
test('the actual vendored ZIP and crypto bundle matches the reviewed patched artifact',async()=>{
 const bytes=await read('../dist/vendor/backup-crypto.js');
 assert.equal(createHash('sha256').update(bytes).digest('hex'),'a519ba43fdfdc321d999502170cf4c8664e0e945c80e65029f0e87b80a53be82');
});
