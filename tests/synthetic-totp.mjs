// Independent test-side authenticator. No QR services, stored seeds or live accounts.
import {createHmac} from 'node:crypto';
export function appCode(secret,offset=0){
  const bits=[...secret].map(c=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5,'0')).join('');
  const bytes=Buffer.from(bits.match(/.{8}/g).map(v=>parseInt(v,2)));
  const count=Buffer.from((Math.floor(Date.now()/30000)+offset).toString(16).padStart(16,'0'),'hex');
  const mac=createHmac('sha1',bytes).update(count).digest();
  return ((mac.readUInt32BE(mac.at(-1)%16)%2147483648)%1000000).toString().padStart(6,'0');
}
