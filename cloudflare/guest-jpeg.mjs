// Build a display copy. Keep the coded scans and decoding tables byte-for-byte.
// Never return the input on a parse failure. This path also protects older uploads.
function orientation(payload) {
  if (payload.length < 14 || String.fromCharCode(...payload.subarray(0,6)) !== 'Exif\0\0') return 0;
  const t = new DataView(payload.buffer, payload.byteOffset + 6, payload.length - 6);
  const little = t.getUint16(0) === 0x4949;
  if ((!little && t.getUint16(0) !== 0x4d4d) || t.getUint16(2,little) !== 42) return 0;
  const offset = t.getUint32(4,little);
  if (offset > t.byteLength - 2) return 0;
  const count = t.getUint16(offset,little);
  if (count > (t.byteLength-offset-2)/12) return 0;
  for(let i=0;i<count;i++){
    const at=offset+2+i*12;
    if(t.getUint16(at,little)===274 && t.getUint16(at+2,little)===3 && t.getUint32(at+4,little)===1){
      const value=t.getUint16(at+8,little);
      return value>=1 && value<=8 ? value : 0;
    }
  }
  return 0;
}

export function guestJpeg(bytes) {
  const invalid=()=>{throw Error('This photo cannot be prepared for guest viewing.');};
  if(bytes[0]!==255 || bytes[1]!==216)invalid();
  const output=new Uint8Array(bytes.length);
  let pos=2, used=2, scans=0;
  output.set([255,216]);
  function append(chunk){output.set(chunk,used);used+=chunk.length;}
  while(pos<bytes.length){
    const start=pos;
    if(bytes[pos++]!==255)invalid();
    while(bytes[pos]===255)pos++;
    const marker=bytes[pos++];
    if(marker===217){
      if(!scans)invalid();
      append([255,217]);
      return output.subarray(0,used);
    }
    const length=bytes[pos]*256+bytes[pos+1];
    if(!(length>=2) || pos+length>bytes.length)invalid();
    const payload=bytes.subarray(pos+2,pos+length);
    pos+=length;
    if(marker>=224 && marker<=239 || marker===254){
      // Rebuild only display hints. Never forward thumbnails, text, XMP, ICC or GPS.
      if(marker===225){
        const o=orientation(payload);
        if(o>1)append([255,225,0,34,69,120,105,102,0,0,77,77,0,42,0,0,0,8,0,1,1,18,0,3,0,0,0,1,0,o,0,0,0,0,0,0]);
      }else if(marker===224 && payload.length>=14 && String.fromCharCode(...payload.subarray(0,5))==='JFIF\0'){
        append([255,224,0,16,74,70,73,70,0,1,1,0,0,1,0,1,0,0]);
      }else if(marker===238 && payload.length===12 && String.fromCharCode(...payload.subarray(0,5))==='Adobe' && payload[11]<=2){
        append([255,238,0,14,65,100,111,98,101,0,100,0,0,0,0,payload[11]]);
      }
      continue;
    }
    if(![192,193,194,196,218,219,221].includes(marker))invalid();
    append(bytes.subarray(start,pos));
    if(marker===218){
      scans++;
      const scanStart=pos;
      for(;;){
        pos=bytes.indexOf(255,pos);
        if(pos<0)invalid();
        let next=pos+1;
        while(bytes[next]===255)next++;
        if(bytes[next]!==0 && !(bytes[next]>=208 && bytes[next]<=215))break;
        pos=next+1;
      }
      append(bytes.subarray(scanStart,pos));
    }
  }
  invalid();
}
