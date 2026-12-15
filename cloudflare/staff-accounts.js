const message = document.querySelector('#message');
const create = document.querySelector('#create');
const manage = document.querySelector('#manage');
let passwordAccounts = false;
function showField(input, visible) {
  input.closest('label').hidden = !visible;
  input.disabled = !visible;
  if (!visible) input.value = '';
}
const receipt = document.querySelector('#receipt');
const temporary = document.querySelector('#one-time');
const feedback = document.querySelector('#copy-status');
let expiryTimer;
function clearReceipt() {
  clearTimeout(expiryTimer);
  temporary.textContent = feedback.textContent = '';
  receipt.close();
}
receipt.addEventListener('close', () => { clearTimeout(expiryTimer); temporary.textContent = ''; });
document.querySelector('#dismiss').onclick = clearReceipt;
window.addEventListener('pagehide', clearReceipt);
document.querySelector('#copy-temp').onclick = async () => {
  if (!temporary.textContent) return;
  try {
    await navigator.clipboard.writeText(temporary.textContent);
    feedback.textContent = 'Copied. Share it in private.';
  } catch {
    feedback.textContent = 'Select the password above and copy it by hand.';
  }
};
function showReceipt(username, data) {
  document.querySelector('#issued-to').textContent =
    username + ' · Expires ' + new Date(data.expires).toLocaleString() + ' (24 hours).';
  feedback.textContent = '';
  temporary.textContent = data.temporaryPassword;
  receipt.showModal();
  expiryTimer = setTimeout(clearReceipt, 5 * 60 * 1000);
}
async function request(method, body) {
  const response = await fetch('/api/staff/accounts', {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  if (response.status === 401) location.replace('/staff');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}
async function refresh() {
  const data = await request('GET');
  const { accounts, currentUsername } = data;
  passwordAccounts = data.passwordAccounts === true;
  if(data.canRetire && !document.querySelector('a[href="/staff/uac"]')){
    const link=document.createElement('a');
    link.href='/staff/uac';
    link.textContent='Permissions, device rules and access history';
    create.before(link);
  }
  document.querySelector('#create-title').textContent = passwordAccounts ? 'Create staff account' : 'Link a Firebase account';
  create.querySelector('button').textContent = passwordAccounts ? 'Create account' : 'Link account';
  showField(create.elements.firebaseUid, !passwordAccounts);
  showField(create.elements.email, !passwordAccounts);
  document.querySelector('#handoff').hidden = !passwordAccounts;
  manage.elements.action.options[0].textContent = passwordAccounts ? 'Make new temporary password' : 'Send password reset email';
  if (data.canRetire && !manage.querySelector('option[value="retire"]')) {
    manage.elements.action.add(new Option('Remove a disabled account for good','retire'));
  }
  document.querySelector('#accounts').replaceChildren(...accounts.map(account => {
    const item = document.createElement('li');
    item.textContent = account.username + ' · ' + (account.role==='editor'?'Staff':'Administrator') + (account.disabled ? ' · Disabled' : '') + (account.needsReset ? ' · Needs a new temporary password' : account.pending ? ' · Needs a private password' : '');
    return item;
  }));
  const selected = manage.elements.username.value;
  manage.elements.username.replaceChildren(...accounts.filter(account => account.username !== currentUsername)
    .map(account => new Option(account.username, account.username)));
  if (Array.from(manage.elements.username.options).some(option => option.value === selected)) {
    manage.elements.username.value = selected;
  }
  create.querySelector('button').disabled = false;
  manage.querySelector('button').disabled = !manage.elements.username.options.length;
}
let busy = false;
for (const [form, method] of [[create, 'POST'], [manage, 'PATCH']]) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    if(form===manage && manage.elements.action.value==='retire' &&
      !confirm('Remove '+manage.elements.username.value+' for good? This ends all sessions. The name stays in the history and cannot be used again.'))return;
    const body = Object.fromEntries(new FormData(form));
    if (passwordAccounts && body.action === 'reset' &&
        !confirm('Make a new temporary password for ' + body.username + '? The old password and all online sign-ins will stop working. This will not enable a disabled account.')) return;
    const button = form.querySelector('button');
    busy = true;
    button.disabled = true;
    try {
      const result = await request(method, body);
      if (result.temporaryPassword) showReceipt(body.username.trim().toLowerCase(), result);
      const selected = manage.elements.username.value;
      form.reset();
      if (form === manage) manage.elements.username.value = selected;
      await refresh();
      message.textContent = result.temporaryPassword ? 'Password issued. If it is lost, make a new one.' : 'Account updated.';
    } catch (error) { message.textContent = error instanceof TypeError ?
      'We lost the connection. Reload and check the account. If you missed the password, make a new one.' : error.message; }
    finally { busy = false; button.disabled = form === manage && !manage.elements.username.options.length; }
  });
}
refresh().catch(error => { message.textContent = error.message; });
