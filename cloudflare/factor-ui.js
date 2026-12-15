// All setup and recovery screens live only in the current document.
const select=id=>document.getElementById(id);
const box=document.createElement('dialog');
box.id='factor-dialog';
box.setAttribute('aria-labelledby','factor-title');
box.innerHTML=`<style>
#factor-dialog{width:min(94vw,30rem);max-height:92dvh;padding:1.2rem;box-sizing:border-box;border:1px solid #98afbe;border-radius:16px;color:#132f45;overflow:auto;overflow-wrap:anywhere}
#factor-dialog::backdrop{background:#102539aa}
#factor-dialog canvas{display:block;margin:auto;width:min(100%,250px);height:auto;image-rendering:pixelated}
#factor-dialog pre,#factor-dialog code{font:600 clamp(11px,3.3vw,15px)/1.9 monospace;white-space:pre-wrap;user-select:all}
#factor-dialog input,#factor-dialog select{width:100%;box-sizing:border-box}
#factor-dialog label{display:block;margin:.8rem 0}
#factor-dialog button{margin:.3rem 0}
#factor-dialog [hidden]{display:none!important}
#factor-error{color:#97290b}
@media print {
 body:has(#factor-dialog[open]) > :not(#factor-dialog),#factor-dialog>*:not(#factor-print){display:none!important}
 #factor-dialog[open]{position:static;max-height:none;border:none;width:100%}
 #factor-dialog::backdrop{background:white}
}
</style><h2 id="factor-title" tabindex="-1"></h2>
<div id="factor-step"></div><section id="factor-print" hidden>
<h3>LevelTwo360 · Emergency codes</h3><p id="factor-who"></p><pre id="factor-values"></pre>
<p>Use each code once with your password. Keep this page locked away from your phone.</p></section>
<div id="factor-actions" class="actions"></div><p role="alert" id="factor-error"></p>`;
document.body.append(box);
const step=select('factor-step'),actions=select('factor-actions'),paper=select('factor-print');
let timeout,onCancel=()=>{},serial=0;
function close(){
  box.querySelectorAll('input').forEach(input=>input.value='');
  serial++;
  clearTimeout(timeout);
  onCancel=()=>{};
  step.replaceChildren();
  actions.replaceChildren();
  select('factor-error').textContent=select('factor-values').textContent=select('factor-who').textContent='';
  paper.hidden=true;
  box.close();
}
function cancel(){
  const done=onCancel;
  close();
  done();
}
box.oncancel=e=>{e.preventDefault();cancel();};
window.addEventListener('pagehide',close);
function show(title,markup,back=()=>{}){
  if(box.open)close();
  onCancel=back;
  select('factor-title').textContent=title;
  step.innerHTML=markup;
  box.showModal();
  select('factor-title').focus();
  box.scrollTop=0;
  timeout=setTimeout(cancel,300000);
}
function button(text,action,secondary=false){
  const b=document.createElement('button');
  b.type='button';
  b.textContent=text;
  if(secondary)b.className='secondary';
  b.onclick=()=>run(action);
  actions.append(b);
}
async function run(action){
  const version=serial;
  const controls=box.querySelectorAll('button');
  controls.forEach(b=>b.disabled=true);
  select('factor-error').textContent='';
  try{await action(version);}
  catch(e){if(serial===version)select('factor-error').textContent=e.message;}
  finally{controls.forEach(b=>b.disabled=false);}
}
async function post(path,data){
  let res,result;
  try{
    res=await fetch('/api/staff/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    result=await res.json();
  }catch{throw Error('We lost the connection. Sign in again to check. If you missed new codes, make a new set in Account security.');}
  if(!res.ok)throw Error(result.error||'Try again.');
  return result;
}
const gallery=()=>location.replace('/staff');
// The file and file password stay in this page. This format is separate
// from apartment backups. Keep parameters fixed and bound the input size.
const bytes=new TextEncoder();
const magic=bytes.encode('LT360-CODES-1');
async function fileKey(password,salt){
  const material=await crypto.subtle.importKey('raw',bytes.encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},
    material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
function saveFile(data){
  const fields=document.createElement('form');
  fields.hidden=true;
  fields.method='post';
  fields.innerHTML=`<p>Use a separate file password of at least 15 characters. Keep it away from the file. To open it, sign in and choose “Open saved codes” at the app code step.</p>
    <label>File password<input type="password" autocomplete="new-password" required minlength="15" maxlength="256"></label>
    <label>Repeat file password<input type="password" autocomplete="new-password" required maxlength="256"></label>
    <button>Save encrypted file</button>`;
  step.append(fields);
  button('Download codes',()=>{
    fields.hidden=false;
    fields.elements[0].focus();
  });
  fields.onsubmit=e=>{
    e.preventDefault();
    const password=fields.elements[0].value;
    if(password!==fields.elements[1].value||Array.from(password).length<15){
      select('factor-error').textContent='Use the same file password twice, with at least 15 characters.';
      return;
    }
    fields.reset();
    run(async v=>{
      const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
      const key=await fileKey(password,salt);
      const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:magic},key,
        bytes.encode(JSON.stringify({site:location.origin,codes:data.issued})));
      if(v!==serial)return;
      const url=URL.createObjectURL(new Blob([magic,salt,iv,sealed],{type:'application/octet-stream'}));
      const a=document.createElement('a');a.href=url;a.download='LevelTwo360-'+Date.now()+'.lt360codes';a.click();
      setTimeout(()=>URL.revokeObjectURL(url),5000);
      fields.hidden=true;
      select('factor-error').textContent='Check your downloads before you close this box.';
    });
  };
}
function openFile(){
  const details=document.createElement('details');
  details.innerHTML=`<summary>Open saved codes</summary>
    <p>Choose the file you saved for this site. This check stays on this device. Used or replaced codes will still be listed. Choose one you have not used.</p>
    <form method="post"><label>Code file<input type="file" accept=".lt360codes" required></label>
    <label>File password<input type="password" required maxlength="256" autocomplete="off"></label>
    <button>Unlock file</button></form><div></div>`;
  step.append(details);
  const fields=details.querySelector('form'),list=details.querySelector('div');
  details.ontoggle=()=>{if(!details.open){fields.reset();list.replaceChildren();}};
  fields.onsubmit=e=>{
    e.preventDefault();
    const file=fields.elements[0].files[0],password=fields.elements[1].value;
    fields.elements[1].value='';
    list.replaceChildren();
    run(async v=>{
      try{
        if(!file||file.size>2048||file.size<64)throw Error();
        const encoded=new Uint8Array(await file.arrayBuffer()),n=magic.length;
        if(!magic.every((b,i)=>b===encoded[i]))throw Error();
        const key=await fileKey(password,encoded.slice(n,n+16));
        const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:encoded.slice(n+16,n+28),additionalData:magic},key,encoded.slice(n+28));
        const data=JSON.parse(new TextDecoder().decode(plain));
        if(data.site!==location.origin||!Array.isArray(data.codes)||![1,8].includes(data.codes.length)||
          !data.codes.every(c=>typeof c==='string'&&/^(?:[A-F0-9]{4}-){7}[A-F0-9]{4}$/.test(c)))throw Error();
        if(v!==serial||!details.open)return;
        data.codes.forEach((code,i)=>{
          const b=document.createElement('button');
          b.type='button';b.className='secondary';
          b.textContent='Use code '+(i+1)+' · ends in '+code.slice(-4);
          b.onclick=()=>{
            select('factor-code').type='password';
            select('factor-code').value=code;
            list.replaceChildren();details.open=false;
            step.querySelector('button').focus();
          };
          list.append(b);
        });
      }catch{throw Error('Could not open this file. Check the site, file and file password.');}
    });
  };
}
function showCodes(data,done,label){
  const one=data.issued.length===1;
  show(one?'Save your new code':'Save your emergency codes',
    '<p>'+(one?'Your other unused codes still work.':'Only this new set works. Discard all older lists.')+
    ' You have '+data.remaining+' unused codes. Save them now. We cannot show them again.</p><p>Use a private printer or an approved secure folder. The download needs a separate file password. This box closes in five minutes.</p>',done);
  select('factor-who').textContent=location.host+' · '+label+' · '+new Date().toLocaleDateString();
  select('factor-values').textContent=data.issued.join('\n');
  paper.hidden=false;
  saveFile(data);
  button('Print codes',()=>window.print(),true);
  button('Done',cancel);
}
function secondAdmin(){
  show('Add a second Administrator?',`<p>We strongly recommend two people with separate accounts. If one loses a phone, the other can help. You can do this later in Manage staff accounts.</p>`,gallery);
  button('Create second administrator',()=>location.replace('/staff/accounts#second'));
  button('Do this later',cancel,true);
}
function recovered(data,label){
  show('Emergency code used','<p>That code no longer works. Your other '+data.remaining+' unused codes still work. You can get one more now or later in Account security. If you lost your phone, set up its replacement now. This will replace all codes.</p>',gallery);
  button('Get one replacement code',async v=>{
    const result=await post('mfa',{action:'add',refill:data.refill});
    if(v===serial)showCodes(result,gallery,label);
  });
  button('Replace lost phone',async v=>{
    const result=await post('mfa',{action:'replace',refill:data.refill});
    if(v===serial)await challenge(result,gallery);
  },true);
  button('Do this later',cancel,true);
}
export async function challenge(data,back){
  const setup=!!data.setup;
  show(setup?'Set up your authenticator':'Check your sign-in',
    `<p id="factor-account"></p>`+(setup?`<p>In Microsoft Authenticator, tap +, then Other account. Scan this square. You can also use another app that makes 6-digit codes.</p>
    <canvas id="factor-qr" aria-label="Authenticator setup QR code"></canvas>
    <details><summary>On this phone? Enter the key by hand</summary>
    <p>Choose a time-based account. Keep this key private.</p><code id="factor-key"></code></details>`:
    `<p>Enter the 6 digits from your app or one unused emergency code. If you lost both, ask an Administrator to check your identity and reset your sign-in.</p>`)+
    `<form method="post"><label>${setup?'First 6-digit code':'App or emergency code'}
    <input id="factor-code" name="code" required autocomplete="one-time-code" spellcheck="false" maxlength="48" ${setup?'inputmode="numeric"':''}></label>
    <button>Verify code</button></form><small>Finish within five minutes. If you leave before setup is complete, start again with your last working password.</small>`,back);
  select('factor-account').textContent=data.username+' · '+location.host;
  if(setup){
    select('factor-key').textContent=data.setup;
    const version=serial;
    try{
      const {qrcode}=await import('./qr.js');
      if(version!==serial)return;
      const qr=qrcode(0,'M');
      qr.addData('otpauth://totp/LevelTwo360:'+encodeURIComponent(data.username+'@'+location.host)+'?secret='+data.setup+'&issuer=LevelTwo360&algorithm=SHA1&digits=6&period=30');
      qr.make();
      const n=qr.getModuleCount(),canvas=select('factor-qr');
      canvas.width=canvas.height=(n+8)*5;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='black';
      for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(qr.isDark(y,x))ctx.fillRect(5*(x+4),5*(y+4),5,5);
    }catch{if(version!==serial)return;select('factor-qr').hidden=true;select('factor-error').textContent='Use the key below. The square could not load.';}
  }
  step.querySelector('form').onsubmit=e=>{
    e.preventDefault();
    const code=select('factor-code').value;
    select('factor-code').value='';
    run(async v=>{
      const result=await post('sign-in',{ticket:data.ticket,code});
      if(v!==serial)return;
      if(result.refill)return recovered(result,data.username);
      if(result.issued.length)return showCodes(result,result.suggestAdmin?secondAdmin:gallery,data.username);
      gallery();
    });
  };
  button('Start over',cancel,true);
  if(!setup){openFile();select('factor-code').focus();}
}
export async function settings(){
  const response=await fetch('/api/staff/mfa',{cache:'no-store'});
  if(!response.ok)throw Error('Sign in again to check your account.');
  const {enabled,remaining}=await response.json();
  show('Account security',`<form method="post">${enabled?
    '<p>Two-step sign-in is on. You have '+remaining+' unused emergency codes. If you lost your phone, sign out and sign in with an emergency code to switch phones.</p><label>Action<select name="action">'+
    (remaining<8?'<option value="add">Add one emergency code</option>':'')+
    '<option value="replace">Replace my authenticator</option><option value="batch">Replace all emergency codes</option></select></label><p>Replacing your phone or the full list cancels all old codes when saved. Adding one keeps the rest.</p>':
    '<p>Use an app for a second sign-in step. Once you set it up, you will need it each time you sign in.</p><input type="hidden" name="action" value="enroll">'}
    <label>Current password<input type="password" name="password" required autocomplete="current-password" maxlength="256"></label>
    ${enabled?'<label>Fresh 6-digit app code<input inputmode="numeric" name="code" required autocomplete="one-time-code"></label>':''}
    <button>${enabled?'Continue':'Set up authenticator'}</button></form>`);
  button('Cancel',cancel,true);
  const form=step.querySelector('form');
  form.onsubmit=e=>{
    e.preventDefault();
    const body=Object.fromEntries(new FormData(form));
    if(body.action==='batch'&&!confirm('Cancel every old emergency code and make eight new ones?'))return;
    form.elements.password.value='';
    if(form.elements.code)form.elements.code.value='';
    run(async v=>{
      const result=await post('mfa',body);
      if(v!==serial)return;
      if(result.ticket)return challenge(result,()=>{});
      showCodes(result,()=>{},'Account security');
    });
  };
}
