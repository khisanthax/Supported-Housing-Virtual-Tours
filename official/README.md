# Install LevelTwo360 on your agency’s Cloudflare account

Start with the [first-day checklist](PILOT.md#first-day-with-your-test-site). It covers sign-in, test rooms, guest links, and a backup. Use the [agency safety check](../docs/compliance/agency-packet.md) before you add real photos.

A full restore cleans old photos and opens with all tours in draft and old guest links revoked. Only the named recovery Administrator starts active. All others must stay disabled until you check the current staff list and all past removals. Old archives and the old installation keep their original data.

## Before you start

Your agency site owner sets this up once. Start at the [LevelTwo360 install button](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FLevelTwo360%2Fleveltwo360-cloudflare-template). GitHub keeps a private copy of the app code for updates. Cloudflare runs the site. Choose a name for your agency's new copy. If the screen asks you to build from an empty folder, stop. Your site needs the files from the LevelTwo360 template.

When the build passes, choose **Visit**. Use your saved temporary password to create your first Administrator. Staff can then sign in on the agency site. Your agency owns the site and its photos. Keep photos, passwords and backups out of GitHub. For help, give your site owner the build number and the step that stopped. Ask your backup contact to save and test an encrypted backup.

Choose an installation owner authorized to manage the agency’s GitHub organization and Cloudflare account. Give a second authorized agency employee recovery access to both. Everyday staff sign in to LevelTwo360 separately.

Cloudflare manages your subscription. The limited pilot uses Workers Free, which passed hosted acceptance. The owner deferred Workers Paid hosted testing for a separate run. Setup requires Workers Builds, Worker assets, D1, KV and SQLite Durable Objects. Free usage limits can interrupt service. Paid usage and builds can incur charges. Your agency monitors usage and costs. [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/)

## Deploy from the official button

Use the official link for the reviewed public template. Cloudflare copies the default branch into your agency repository. [Deploy LevelTwo360](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FLevelTwo360%2Fleveltwo360-cloudflare-template)

Enter your permanent Administrator password only on the LevelTwo360 site after deployment.

1. Open **Deploy to Cloudflare**. Sign in and check the agency account name.
2. Connect GitHub. Choose the agency as the owner. Let Cloudflare make a **new private copy** of LevelTwo360. If GitHub asks for access, choose just the copy it needs. If you cannot choose it, ask the agency’s GitHub owner for help. Stop if the screen points to an empty folder or a different project.
3. Name the project. Pick **Create new** in both storage boxes. Use the project name for both. Keep the build and deploy commands as shown.
4. Use your password manager to make and **save** a temporary password before you click **Deploy**. Use 24 to 128 letters, numbers or common keyboard symbols, with no spaces. Paste it into **TEMPORARY_ADMIN_PASSWORD**. You will use it to create your Administrator on the next screen.
5. Click **Deploy** once. If you close the tab, go back to **Workers & Pages**, open the same project, and check **Builds**. If the build failed, save its number and the first error. Ask the site owner to check that GitHub can read the private copy. Keep the same project and both stores when you retry.
6. When the build says **Success**, choose **Visit**. Save this website address. Enter your saved temporary password. Choose your Administrator username and a different, permanent password. Sign in, set up your authenticator below and save your emergency codes. Look for the **Apartment Gallery**. If the page closed after you submitted the form, reopen the same address. Sign in if setup has finished.
7. The setup password works for one hour after the database setup and stops working when the first Administrator is created. A retry keeps the same deadline. If time runs out or you lose it, open **I lost my temporary password or setup expired**. Only the site owner needs the recovery steps. Keep passwords and recovery codes private.

The site owner keeps a record of the website, the GitHub copy and the two stores. Cloudflare keeps the setup secret until the owner removes it. Everyday staff only need the agency website and their own staff login.

A failed build may leave resources provisioned. Review **Builds** and the selected bindings, fix the reported issue and retry on the existing Worker. In the Workers Free rehearsal, the button's generated build token applied all seven D1 migrations. If your build reports a migration authorization error, have your Cloudflare owner check **Settings → Builds → API token** for Worker deployment and D1 Edit permissions on the agency account. If the app reports an address mismatch after a rename, use the agency recovery procedure and keep the old site available until the new installation is verified.

## Add someone or help them sign in

### Sign in with an authenticator

Administrators need two steps. Staff need them if your agency turns on the rule. Staff can also choose **Account security** in the Gallery to set up the app. Once you set it up, you need it at each sign-in.

1. Sign in with your password. If you got a temporary password, pick a new one and type it twice.
2. In [Microsoft Authenticator](https://support.microsoft.com/en-us/authenticator/how-to-add-your-accounts-to-microsoft-authenticator), tap **+** and choose **Other account**. Scan the square on the site. You can also type the key in a time-based code app. Never share the square or key.
3. Enter the six digits from your app. You have five minutes to finish. If the code fails, set the phone clock to automatic and wait for the next code. Use each code once. If you leave before setup ends, sign in again and use the new square.
4. Save the eight emergency codes. Use a private printer. Or choose **Download codes**, type a separate file password twice, and save the encrypted file. Keep that password separate from the file and your sign-in password. Remove loose copies. The box closes after five minutes.
5. We strongly recommend **Create second administrator**. Pick a different trusted person with their own phone. You can choose **Do this later**. The reminder stays until two people finish setup.

**Lost your phone?** Tell your agency right away. Enter your sign-in password. Then type one emergency code or choose **Open saved codes**. Pick your file on the same site and enter its file password. Select an unused code. The file cannot tell which codes you used. Mark them off in a safe place. It works once. Your other unused codes still work. Choose **Replace lost phone** to set up a new phone now. After you check its first code, the old app and every old emergency code stop working. If the phone may be stolen, have IT block access and check offline copies and guest links too.

**Used one code?** Choose **Get one replacement code** or **Do this later**. Later, use **Account security** with your current password and a fresh app code. Adding one keeps the rest. If you lost the list, replace all eight. Only the new list will work. If you miss the download, replace the list again. If you have both phones, choose **Replace my authenticator** before you give up the old one.

**Lost the app and the list?** Ask another Administrator. They must check who you are in person or call a trusted number already on file. Never use a new number from the request. In **Manage staff accounts**, select **Reset lost authenticator and password**. Check the box and use a fresh code from your own app. Give the person their new temporary password in private. They have 24 hours to pick a new password and set up a new app. Keep a disabled account off until the agency says it is safe.

**Forgot just the password?** Use the normal password reset below. It keeps the app and spare codes. No email or text is needed.

**Staff rule.** In **Manage staff accounts**, check **Require two steps for all Staff** and enter a fresh app code. Choose **Save Staff rule**. Staff without an app will need to sign in again and set it up. Turning the rule off leaves existing apps in place.

### Create or reset an account

1. Open **Manage staff accounts**. Pick a username and choose **Staff** for most people. Choose **Administrator** only for a person who can manage the whole site. Click **Create account**.
2. Choose **Copy password**. If the button fails, select the password and copy it by hand. We show it once. The box closes after five minutes. The password works for **24 hours**.
3. Check who you are giving it to. Give them the site address, username and temporary password in private. Use a way your agency approves. Close the box and clear your clipboard. Keep passwords out of notes, screenshots and help requests.
4. Give Staff access only to the apartments they need. They start with none. Ask them to check what they see.

**First sign-in.** Open your agency site. Enter your username and temporary password. Choose a new password with at least 15 characters. Type it twice and choose **Save and sign in**. Keep it private. It has no set end date. To change it later, open **Change my password** in the Gallery. Enter your current password and type the new one twice. Other online sign-ins will end.

**If you get cut off.** If you finished the app check or did not need one, try your new password first. Otherwise try your temporary one again. If it has expired or you lost it, ask an Administrator for help. You do not need email.

**If someone needs a reset.** Check their identity first. In **Manage staff accounts**, select their name and **Make new temporary password**. Click **Apply change** and confirm. The old password and all their online sign-ins stop working. Only the latest password works. If you missed the box, check the account and make another one. A reset alone keeps a disabled account disabled. If you disable someone with an unused temporary password, make a fresh one before they return.

**If an Administrator needs help.** Another Administrator can use the same steps. Keep a second trusted Administrator who has finished signing in. If no one can sign in, ask the site owner to use the existing recovery steps. Do not run setup again. Guest links and copies on phones without a signal need separate checks.

### When no Administrator can sign in

Ask the agency’s Cloudflare owner to help. They must check the person’s identity, the site and the database first. They should use the recovery tool only for an approved, existing Administrator. It cannot bring back an account removed for good.

The site owner can use Node 24 and `cloudflare/bootstrap-password-admin.mjs USERNAME --recover`. Check the person with a second trusted agency contact. Feed a fresh random temporary password through protected standard input. Never put it on the command line. Save the output in a private file outside the project. It holds a password check. Use the agency’s approved D1 tool to run that file on the right database. Check that `recovered_administrators` is exactly 1. Remove the file safely. Give the password only to the person you checked. It lasts 24 hours from when you made the file. The person must choose a different password, set up an app and save new codes. Old sign-ins, the old app and old codes stop working. This tool enables the account. Do not use it for routine resets.

**Do not switch back to software that lacks two-step sign-in.** Keep a working version that supports your app and emergency codes. Use a matching backup tool.

## Backups and recovery

The [pilot checklist](PILOT.md) includes common installation issues, who handles recovery and what to verify before sharing tours.

Use the existing [encrypted apartment export](../BACKUPS.md) for routine content backups. A complete infrastructure backup contains application data, password verifiers, guest-link configuration and ready image bytes. That operation is for an agency infrastructure operator with Node.js 24. Never share the encrypted backup and private key together. Use an access-controlled location outside the checkout with approved Windows ACLs or equivalent host controls.

Provide a short-lived agency Cloudflare API token through the process environment as `LT360_CLOUDFLARE_TOKEN`. Scope it to the intended Cloudflare account, with access to read Worker settings and the account’s Workers subdomain and to edit D1 and Workers KV. Confirm the exact permission labels during hosted acceptance. GitHub and staff credentials are separate.

Install the locked dependencies with `npm ci` in the agency’s source copy before running maintenance. Uppercase values are placeholders. The key files and backup file must use new paths.

```text
npm run agency:maintenance -- keys PRIVATE_KEY_FILE PUBLIC_KEY_FILE
npm run agency:maintenance -- inspect ACCOUNT_ID WORKER_NAME
# Compare the active version, D1 and KV identifiers with your installation record.
# In PowerShell, set the receipt printed by inspect for this source.
$env:LT360_MAINTENANCE_TARGET = "SOURCE_TARGET_RECEIPT"
npm run agency:maintenance -- backup ACCOUNT_ID WORKER_NAME BACKUP_FILE PUBLIC_KEY_FILE
npm run agency:maintenance -- inspect TARGET_ACCOUNT_ID TARGET_WORKER_NAME
# Verify the destination identifiers and use its own receipt before restoring.
$env:LT360_MAINTENANCE_TARGET = "DESTINATION_TARGET_RECEIPT"
npm run agency:maintenance -- restore TARGET_ACCOUNT_ID TARGET_WORKER_NAME BACKUP_FILE PRIVATE_KEY_FILE TRUSTED_SHA256
```

- **Backup** pauses staff and guest access. The database blocks writes already in flight. Backups cover every ready image listed in D1, even when a KV listing omits it. The tool authenticates and decrypts the encrypted file locally for a restore check before reporting the SHA-256. Store that reference separately with the backup date, app revision and Worker configuration receipt. Store a separate copy of the agency repository and its dependency lockfile. Reserved uploads, sessions and transient diagnostic counters are recreated or require sign-in again.
- **Before restore** set `LT360_RESTORE_ADMIN` to one approved Administrator username from the backup. Choose someone who had already set a private password. Old temporary passwords will not work on the restored site. Confirm that person still controls the password from that date. Use the same name on retry. Do not use an old account you no longer trust. If no safe account remains, stop and ask your site owner. Keep the new site private during checks.
- **Restore** first deploys the matching reviewed revision to a new Worker with independent D1 and KV resources. Leave its Administrator unclaimed. If the deployment form requires a temporary password, use a fresh random value and skip enrollment. Run restore against that Worker. The tool checks the trusted digest, database schema and required image bytes, restores staff accounts and guest-verification state, and pins the new URL only after copying and verifying records. The app and emergency codes do not transfer. Use the owner recovery steps above for the named reviewer. Have them sign in with the new temporary password and set up the app again. Reapply all holds, removals and access changes. Check offline hours. For each person who used an app, check their identity and reset the lost authenticator and password while their account is off. Reset other passwords too. Then turn on only approved accounts. Give guests the new site address and reissue invitations when needed. Restore refuses to overwrite an initialized installation.
- **Interrupted operations** are recoverable. Inspect the destination and retry the same restore with the same file and digest after the tool exits. If the process was killed, confirm it is stopped before clearing its exact owner marker with `unlock-restore ACCOUNT_ID WORKER_NAME MARKER OWNER`. This keeps the unfinished site closed. If a backup was killed, inspect and use `unlock-backup ACCOUNT_ID WORKER_NAME MARKER` only after confirming it stopped. Never unlock a job still running. Treat any file without a verified backup receipt as incomplete.
- This is a logical backup. Keep install configuration and the source revision separately. A restore targets the same reviewed schema before subsequent migrations. Back up before upgrades and periodically verify that a second agency operator can restore without the original installer.

## Updates and redeployment

The agency owns when its production branch changes. The official Git integration can build and deploy a production-branch push. Restrict writes/merges or disable automatic builds if the agency cannot enforce an approved promotion. Disable preview builds or give them isolated resources before testing with branches. This template disables public version preview URLs.

1. Review the proposed revision, dependency changes and additive migrations. Verify provenance through the approved release channel and rotate credentials if a known incident requires it.
2. Make a verified infrastructure backup. Preserve the tested previous Worker deployment and its source revision. Use a separate synthetic installation for testing the upgrade.
3. Approve and promote the exact reviewed commit in the agency repository. Keep the Worker, D1 and KV bindings. Workers Builds applies only pending migrations. Re-running against the same bindings preserves accounts, drafts, images and configuration.
4. Confirm the installed version in staff diagnostics, sign in, and verify access and playback with a synthetic or approved sample. If code needs recovery, select the retained compatible version in the Worker’s **Deployments** tab. Cloudflare can leave an active Durable Object on its prior code for up to five minutes by default. Wait for staff diagnostics to show the intended version before declaring an update or rollback complete. D1 changes survive a code rollback. For data loss, restore the pre-change backup into fresh resources and switch over only after verification. [Cloudflare Durable Object code updates](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/)

## Acceptance evidence and limits

Run `npm test` and `npm run test:official` from the maintainer checkout for local validation. See the [pilot checklist and evidence](PILOT.md) for the hosted Workers Free results and the deferred Workers Paid run.

[Cloudflare’s official button](https://developers.cloudflare.com/workers/platform/deploy-buttons/) · [GitHub authorization](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/github-integration/) · [Build token configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/#api-token) · [Build limits and pricing](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/)
