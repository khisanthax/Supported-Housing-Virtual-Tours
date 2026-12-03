# Limited LevelTwo360 agency pilot

## First day with your test site

1. Ask your agency to name a site owner, an Administrator, and a backup contact. Use made-up rooms for these steps.
2. Wait for the owner to confirm the approved version is live at the [official install link](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FLevelTwo360%2Fleveltwo360-cloudflare-template). Sign in with the agency account. Choose Workers Free, a new site, and new storage. Stop if the screen asks for payment.
3. Save the temporary password in the agency password manager. Click **Deploy**. When the build passes, click **Visit**. Enter the temporary password within one hour. Pick a username and a different password for the first Administrator.
4. Add a test staff member. Assign one test apartment. Sign in as that person. Check that they can open it and cannot open another unit.
5. Upload test photos. Check each room and doorway. Review the photos before you publish. Make a guest link for one test unit. Open it in a private window. Revoke it. Check that the guest can no longer open a room.
6. Save an encrypted apartment backup. Keep its password in a separate safe place. Restore the file as a new draft. Check each room and photo. Ask IT to test the full site backup on a separate, empty site. Recheck staff access and removed units after a restore.
7. Test an approved phone offline. Reconnect it and check removed tours. Record the site version, who tested it, and the result. Keep real photos out until the [six agency checks](../docs/compliance/agency-packet.md) are signed.

## Before inviting an agency

- Confirm the agency is eligible under the source-available license. The agency appoints a Cloudflare and GitHub installation owner, a LevelTwo360 Administrator and a recovery contact. [Approved license](https://github.com/LevelTwo360/leveltwo360-cloudflare-template/blob/774273166e49846c6a2e06dd1b00a35a824a93a4/LICENSE)
- Share the reviewed Deploy link and the [installation and maintenance guide](README.md). Use the verified Workers Free environment for the limited pilot. The project does not ask for plan proof as part of setup.
- Name a second Administrator. Have both people sign in with their own accounts. If one loses a password, the other can reset it in **Manage staff accounts**.
- Before loading real content, run an agency-owned rehearsal with a synthetic apartment. Confirm the Administrator can sign in, a scoped staff member sees only assigned content, and a guest can open and then lose access to a published test tour.
- Have the agency's infrastructure operator make and verify an encrypted backup and rehearse recovery into an unclaimed installation with separate storage. Record the installed source revision, website address and backup receipt. Store the recovery private key separately in agency-controlled storage.
- Start with a small number of tours and watch usage in the Cloudflare dashboard. Before importing real photos, follow the agency's review and consent process. Pause the pilot if backup, role enforcement or guest revocation fails.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| GitHub asks which repositories Cloudflare can access | A repository is a folder for app code. This screen grants access. Your site should be built from the new private copy of LevelTwo360. If the only choice is an empty folder or another project, pause and ask your site owner for help. |
| The build stops at **Cloning** | Save the build number. Ask your site owner to check which folder and branch Cloudflare tried to read. An empty folder has no app to install. Keep the site and storage. Retry the same build only after the owner confirms the right files are there and Cloudflare can read them. |
| The build failed | Open the failed build and read the first error. If the project and storage were created, use the existing Worker and its build retry. Keep the same D1 and KV bindings. |
| The build succeeded | Open the printed `workers.dev` address or use **Visit**. On a new install, the website opens Administrator setup. |
| The temporary password is rejected | Check the saved temporary password and confirm you opened the new installation. The temporary password expires one hour after migration. For an expired or lost temporary password, use **I lost my temporary password or setup expired** and follow the Worker-owner recovery steps. Once the Administrator is created, use Staff sign-in. |
| An Administrator forgot their sign-in password | Ask your other Administrator to reset it in **Manage staff accounts**. If both people are locked out, ask your site owner for help. Keep the site and both stores. |
| Guests cannot yet see a newly published tour | Allow about a minute for the images to become available. Verify the tour using a separate browser session before sending the invitation. |
| Staff see a maintenance message | Check with the backup or restore operator. A backup pauses access briefly. For an interrupted restore, follow the [recovery steps](README.md#backups-and-recovery) using the same archive and digest. |
| The old version does not appear immediately after rollback | Check which Worker version is receiving traffic in Cloudflare. After propagation, check staff diagnostics and open a known draft. If the database also needs recovery, use the verified pre-upgrade backup. |

## Before you use real photos

1. Ask your agency who may take photos and who may see them. Start with an empty unit. Turn off location tags and photo sync on the camera.
2. Check each room for faces, mail, screens, keys, and house numbers. Check mirrors too. Use a plain room name. A hidden tag filter cannot hide what is in the picture.
3. Open both the guest thumbnail and the tour. Check the color, room names, and each door. The guest gets a copy with hidden camera tags removed. New staff uploads and apartment backups use the clean photo. If a guest photo fails to open, export a standard 2:1 JPEG and replace it in a draft. Check it before you publish.
4. Store backups in the place your agency chose. Keep the password in a separate safe place. Older staff files, offline copies, and backups may still have location tags. Check who can open them.
5. To take a tour down, unpublish it and revoke its links. Export a backup first if your records lead asks for one. Remove the apartment only when you have approval. Run **Clean up unused storage**. It works in small batches. It keeps photos still in use. A photo must be more than a day old before it can be cleared. This clock starts at upload. Older files with no date get a date at cleanup.
6. Check the backup folder and any phones that saved the tour. Cleanup leaves separate copies, share records, and activity logs in place. Follow your agency's rules for keeping or deleting them. After a restore, check old links before you open the site.

Check the [latest release test](https://github.com/khisanthax/Supported-Housing-Virtual-Tours/pull/58) with your site owner. Use made-up photos until your agency approves the release and its own setup.

## Acceptance status

| Status | Evidence |
| --- | --- |
| Completed | Workers Free was confirmed in the rehearsal account under **Workers plans → Free → Current plan**. Build `0370fe08` verified the public-root Deploy flow, private destination, all seven migrations, the website handoff and first-Administrator setup. |
| Completed | Hosted backup, restore and retry on separate bindings preserved staff, one draft version and three JPEGs. Hosted Git-triggered update and Worker rollback retained the draft and sign-in. |
| Completed | Hosted scope changes took effect for an existing staff session. Guest publication, viewer and JPEG delivery passed. A guest invitation was denied on the other installation, and revocation blocked both unlock and the prior guest session. |
| Deferred | The owner will run Workers Paid acceptance separately. |
| Release check | Ask your site owner to show the test result for the current install button before inviting an agency. The completed tests above are from earlier rehearsals. |
| Pilot gate | Each agency confirms its own access, synthetic rehearsal and recovery readiness before loading real content. |

Hosted checks used disposable resources. A broader capacity test and browser-based infrastructure recovery would be useful follow-up work. For the limited pilot, use the agency infrastructure operator and the tested command-line recovery procedure.
