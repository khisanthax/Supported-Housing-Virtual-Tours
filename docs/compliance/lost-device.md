# Lost or stolen device

Use this card for the proposed agency website update. Until the site is updated, use **Disable account**, revoke guest links and ask IT to lock the device. Do not rely on the new controls on an older site.

## Act now

1. **Staff** — Call your IT lead and supervisor now. Give the device ID, time last seen and whether it was unlocked. Say if you saved tours, photos or backups. Use the private incident line. Never send a password, photo or guest code in a ticket.
2. **Another Administrator** — Open **Manage staff accounts**. Choose the user and **Disable account**. Check the disabled label. Record the time and check **Access History**. If the only Administrator lost a phone, call the site owner for the approved Administrator password reset. Never share accounts.
3. **Supervisor** — Revoke guest links on the phone. Check for group links too. Unpublish any at-risk tour. Remove the user's unit and offline rights. If many devices are at risk, go to **Manage staff accounts → Permissions, device rules and access history → Device and storage**. Enter **0** and save the offline limit. This affects everyone.
4. **IT** — Send a managed lock now. Check the hold and evidence rules with the privacy lead before wiping. Revoke any separate email, GitHub or Cloudflare sessions at risk. Track whether the device received the command. A queued wipe is still pending.
5. **Privacy lead** — Follow the [incident plan](incident.md). List possible exposure, copies and actions. Decide who must be told and when. Keep logs in a safe place. Hold records if needed.

## What to check

- A signed-in browser should fail its next protected request. Check with a test user during drills. Never use the lost person's password. Screens already open can still show information.
- A saved tour may open without a signal and with the device passphrase. The offline viewer checks at launch, on return and about once a minute while active. A denied check clears the vault. A new list drops units that are missing. Closing the browser, a bad clock or no network can delay checks. **This app cannot wipe a phone.**
- If recovered, let IT check the device and record the result. Clear the site's files, any Local Only projects, downloads, camera roll, trash and synced copies under the approved rules. Check other browser profiles too. Back up any records on hold first.
- Confirm the person's identity. Reset the password and check access before turning the account back on. Use a secured device and a new sign-in. Record what is still missing and who will follow up.

## Practice with a sample

Use two browser profiles and a test user with one assigned tour. Download it. Take one profile offline. Disable the user from a different Administrator login. Verify online access fails. Confirm the first profile can still unlock before expiry. Reconnect, open Available Offline and check that the tour closes and the local copy is gone. Turn the account back on. Both old sessions must still fail. Repeat on agency hardware. Test your lock and wipe system on an approved spare device only.
