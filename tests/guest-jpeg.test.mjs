import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {cleanJpeg as guestJpeg} from '../dist/photo-privacy.js';

test('display copies strip app data, comments and trailers without changing scan bytes',async()=>{
 const source=await readFile(new URL('../cloudflare/sample-images/living.jpg',import.meta.url));
 const clean=Buffer.from(guestJpeg(source));
 const label=Buffer.from('synthetic location and camera');
 const chunks=[source.subarray(0,2)];
 for(const marker of [225,226,237,254])chunks.push(Buffer.from([255,marker,0,2+label.length]),label);
 chunks.push(source.subarray(2),label);
 assert.deepEqual(Buffer.from(guestJpeg(Buffer.concat(chunks))),clean);
 const scan=Buffer.from([255,218]);assert.deepEqual(clean.subarray(clean.indexOf(scan)),source.subarray(source.indexOf(scan)));
 assert.throws(()=>guestJpeg(source.subarray(0,source.length-8)));
});

test('only the display orientation is kept from EXIF',async()=>{
 const source=await readFile(new URL('../cloudflare/sample-images/living.jpg',import.meta.url));
 const exif=Buffer.from('ffe100224578696600004d4d002a00000008000101120003000000010006000000000000','hex');
 const bytes=Buffer.concat([source.subarray(0,2),exif,source.subarray(2)]);
 assert.ok(Buffer.from(guestJpeg(bytes)).includes(exif));
});
