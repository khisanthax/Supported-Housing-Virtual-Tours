// Check previously saved downloads when the browser returns signed out.
import('/offline/offline-store.js').then(async ({storage}) => {
  if (!await storage('get','settings')) return;
  const r = await fetch('/api/staff/me',{cache:'no-store'});
  if (r.status === 401) await storage('clear');
}).catch(() => {});

import {challenge} from './factor-ui.js';
const form = document.querySelector('#sign-in');
const choose = document.querySelector('#choose');
const help = document.querySelector('#help');
const title = document.querySelector('h1');
const status = document.querySelector('#message');
const changeStatus = document.querySelector('#choose-message');
let individualAccounts, passwordAccounts;
fetch('/api/staff/sign-in-mode').then(response => {
  if (!response.ok) throw new Error();
  return response.json();
}).then(mode => {
  ({individualAccounts, passwordAccounts} = mode);
  document.querySelector('#username-field').hidden = !individualAccounts;
  form.elements.username.disabled = !individualAccounts;
  form.elements.username.required = individualAccounts;
  document.querySelector('#password-field').firstChild.textContent = individualAccounts ? 'Password' : 'Staff passphrase';
  help.hidden = !passwordAccounts;
  form.querySelector('button').disabled = false;
}).catch(() => { status.textContent = 'Sign-in is unavailable. Reload and try again.'; });

function restart() {
  form.reset();
  choose.reset();
  title.textContent = 'Staff sign-in';
  status.textContent = changeStatus.textContent = '';
  document.querySelector('#choosing').textContent = '';
  choose.hidden = true;
  form.hidden = false;
  help.hidden = !passwordAccounts;
}
document.querySelector('#start-over').onclick = () => { restart(); form.elements.username.focus(); };
window.addEventListener('pagehide',restart);

async function submit(event) {
  event.preventDefault();
  const changing = event.currentTarget === choose;
  const message = changing ? changeStatus : status;
  const buttons = event.currentTarget.querySelectorAll('button');
  const body = individualAccounts
    ? {username:form.elements.username.value,password:form.elements.passphrase.value}
    : {passphrase:form.elements.passphrase.value};
  if (changing) Object.assign(body,Object.fromEntries(new FormData(choose)));
  for (const button of buttons) button.disabled = true;
  message.textContent = changing ? 'Saving…' : 'Signing in…';
  try {
    const response = await fetch('/api/staff/sign-in',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok) {
      if (changing && [401,409].includes(response.status)) {
        restart();
        status.textContent = data.error + ' Use your latest password or ask an Administrator for help.';
        return;
      }
      message.textContent = data.error;
      return;
    }
    if (response.status === 202 && data.ticket) {
      restart();
      await challenge(data,restart);
      return;
    }
    if (response.status === 202 && data.changeRequired) {
      form.hidden = help.hidden = true;
      title.textContent = 'Choose your password';
      document.querySelector('#choosing').textContent = 'Signing in as ' + body.username;
      choose.hidden = false;
      choose.elements.newPassword.focus();
      return;
    }
    restart();
    location.replace('/staff');
  } catch {
    restart();
    status.textContent = changing
      ? 'We could not confirm the save. Try signing in with your new password first. If that fails, try the temporary one again.'
      : 'Could not reach the site. Check your connection and sign in again.';
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}
form.addEventListener('submit',submit);
choose.addEventListener('submit',submit);
