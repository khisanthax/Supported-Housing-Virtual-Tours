# First-install evidence for PR #58

The release gate is one uninterrupted chain of evidence from the official button to a signed-in Gallery. A successful retry on an enrolled site cannot exercise first enrollment. Cloudflare owns the GitHub consent, copy and clone screens. Our code first runs after cloning.

| # | Failure to consider | Local or simulated evidence | Actual hosted evidence and remaining gap |
|---|---|---|---|
| 1 | First-time GitHub user | No local substitute for consent | An existing user connected. A brand-new user and account onboarding have not been tested. |
| 2 | Limited GitHub access | Guide describes asking the repository owner for access to the intended copy | The empty destination failed at clone. Its exact GitHub App grant at failure is unknown. Restricted-user consent remains untested. |
| 3 | Organization repositories | Copy checker works from committed Git trees regardless of owner | The source template is organization-owned. Creating the **destination** under a restricted organization or SSO policy remains untested. |
| 4 | Empty destination | An empty branch fails the copy check | A real clone failed before install. A later new private destination contained the template. The old copy cannot be fixed by changing Worker code. |
| 5 | Partial or interrupted copy | Missing, changed and extra files fail. A provider-only package name change passes. The checker is an operator tool and cannot run in advance of Cloudflare’s clone. | The real button copied the application and changed the package name and configuration. No live copy interruption was forced. |
| 6 | Cloudflare creates a placeholder | Tests check the dashboard fingerprint, bindings and history. Changed stubs stop before migration. | Earlier hosted retry recovered from the original rejection. A subsequent fresh public-button build on the published candidate deployed on its first attempt. |
| 7 | Missing temporary password | Missing secret denies enrollment. An unexpected existing Worker binding inventory stops deployment. | Secret binding observed. A fresh hosted install deliberately omitting the secret was not attempted. |
| 8 | Wrong or expired temporary password | Wrong input, expired database window and unchanged deadline on migration replay are tested. | The original saved temporary password successfully created the first Administrator on the fresh candidate site. Deliberate wrong or expired input was tested locally. |
| 9 | Closing the install tab | Setup state lives in D1. Existing installation redirects to sign-in. Raced enrollment creates one account. | The test session was lost and the same site was reopened. No timed, mid-form browser interruption with the original saved password. |
| 10 | GitHub connection expires | Local code cannot exercise provider OAuth expiry | No live expiration injection. Owner checks the same project’s GitHub connection and retries an existing build after access returns. |
| 11 | Storage created before a failure | Failed migrations/deploy resume only with matching checkpoint, empty photo store and acceptable database state. Even a database containing only a view is refused. | Fresh D1 and KV survived the first two failed builds and were used successfully in the next build. |
| 12 | Lost deployment or enrollment response | Lost update acknowledgment is reconciled from the active version, without repeating promotion. Claimed setup redirects to sign-in and rejects another enrollment. | No lost production response injected. First-deploy checkpoint cleanup after a lost response is operational recovery, distinct from the update test. |
| 13 | Retry a partially installed site | Interrupted migration/deploy and foreign-store retry cases covered | Same private repository and Worker succeeded on retry. Clicking the public button again would create a different site. |
| 14 | Concurrent attempts | Same database has one bootstrap lease; competing setup operations stop. Concurrent first-account submissions produce one Administrator. Update guard rechecks the active version. | No live race induced. Make one update at a time. The provider activation API is separate from our last state check. |
| 15 | Established site classified as new | Populated D1/KV, changed Worker, mixed history, and post-failure data block bootstrap. Re-enrollment refused. | The established disposable site took the update path and kept its owner and tours. |
| 16 | Existing Worker missing or using stale bindings | Required list, binding types, storage IDs, DO ownership, active/latest/staged inventories checked. Unexpected settings stop updates. | Initial placeholder was missing nearly all bindings; prior guard stopped. No destructive stale-binding edit on a real site. |
| 17 | Provider changes generated configuration | Raw settings checked before migrations or upload. Unexpected services, permission settings, asset interception, DO target and migration path rejected. | Tested known private-copy configuration. Future Cloudflare formats require review if the guard rejects them. |
| 18 | Worker disconnected from GitHub | Source-copy check identifies the reviewed file set. It cannot verify provider authorization or Git linkage. | Normal private pushes triggered Builds. No deliberate disconnection. Owner must verify the repository, branch and build commit in Cloudflare. |
| 19 | New version points at different storage | Mismatched active, dormant or staged D1/KV/DO blocks migration/promotion. Maintenance receipt checks the live bindings again. | Prior hosted update retained two distinct apartments and their photos. Do not swap live storage for a negative test. |
| 20 | Update fails and rollback is needed | Failed stage/migration stops promotion; an ambiguous promote is reconciled. Maintenance selects active-version resources. | Prior rollback rehearsals are in the LOGBOOK. No deliberate failed promotion or destructive rollback for this candidate. A code rollback does not restore database content. |
| 21 | Owner loses setup password | Owner code is checked independently and cannot reopen a claimed site. | Owner recovery passed on the earlier site. Original-password enrollment passed independently on the fresh December 2 site. |
| 22 | Interrupted owner recovery | Expired recovery code refused. After the original password expired, the valid owner code succeeded. A simulated missed success reply, reopen and resubmit led to sign-in, one Administrator and a rejected second claim. | Recovery succeeded on the rehearsal site. No mid-request interruption of a hosted recovery credential change was forced. |
| 23 | Guest cleanup returns 503 | Worker and private-object gate tests distinguish state-read failure, unfinished setup and maintenance. Service resumes when a good state read returns. Repeat authorized revoke leaves share revision unchanged. | The failed request was a **staff** invitation DELETE. Its response came from our installation gate; the inner hop and underlying cause were not captured. Subsequent hosted revocation passed. |
| 24 | Backup or restore after a partial install | Unclaimed source, missing barrier, absent photo, wrong digest/key, wrong target/storage and interrupted transfer fail safely. The same verified restore can resume. Restore preserves photos and staff permissions, puts tours in draft and revokes old invitations. | Existing hosted six-room apartment export and restore passed. Older full-installation rehearsals are separate. No new live corruption or half-installed restore was induced. |

## Build evidence

| Cloudflare build | What it demonstrates |
|---|---|
| `6634c81a-c1be-44ca-a73e-4b77f24deffe` | Actual public button created a populated private repository, cloned it, installed dependencies and built assets. Original guard stopped before bootstrap. |
| `c9afe736-512e-4bd7-8a5d-10ce9c3dc355` | Retry exposed Cloudflare's minimum KV list size. |
| `59a77495-8630-43ff-ac58-aea3c3c99e65` | Corrected private build bootstrapped the site. Active version `1019c606-b873-403d-9a7f-865918185a3b`. Owner recovery subsequently reached the Gallery. |
| `7d6f5c8a-0506-4ca6-ac4c-8b1045f7561a` | Guarded update of the existing site, version `0160e3fa-5beb-4ecb-b19d-53f9d69a0981`. Two apartments, six restored JPEGs, guest isolation and ten doorway directions checked. |
| `3a7c83c4-1e3d-4a95-be30-0daa08ad296f` | Candidate update at private commit `94a61ad` stopped **before clone**. Cloudflare reported an invalid build token belonging to a user who left the organization. That account condition was not independently established. |
| `59494061-490c-406c-903b-b718d23e4ed6` | **Retry build** for the same commit, repository and selected token cloned, built and deployed successfully without a settings change. Active version `407f9dec-2dea-48a4-8a51-a9c0b02746a1`. Targeted live revoke/replay passed. This was an update. |
| `5c85154c-3ce7-473d-b1a7-a714db9dd062` | First and only submission from the genuine public button on published candidate `a41cc23`. New private source `204e691`; active version `567b43a4-5f43-4298-8ac2-1866bd4b44db`. Original temporary password, separate staff sign-in and signed-in Gallery passed. |

One provider token error from a previously working build is insufficient evidence to replace a credential. Confirm the listed source, branch and site-owned token. If they match, retry the same build once. If the error persists, ask the Cloudflare site owner to check the token and membership. Do not borrow another site's token or widen permissions.

## If invitation cleanup fails again

Treat the invitation as potentially active. Refresh its status while signed in. If it is active, retry revocation on that same invitation. Confirm **Revoked** and try the previous guest session. If that guest can still open the tour, pause sharing and contact the site owner.

For the owner, record UTC time, HTTP method, route **pattern**, build/version, status, Cloudflare Ray ID, and the response headers `X-Error-Code` and `X-Install-Gate` if present. Omit cookies, invitation URLs, tokens, photographs, and passwords. The previous JSON matched the installation gate at both hops. The maintenance response used different wording. The historical D1 evidence does not distinguish a failed read from an unclaimed state at the responding hop or establish a deployment propagation issue. Do not rotate secrets, change bindings or run setup in response to that error alone.

## Final button test

**PASS on December 2, 2026.** The owner approved publication and one fresh isolated installation. The exact public release went from Cloudflare's Deploy button to a signed-in Gallery on the first submission. The original temporary password created the first Administrator. The test used an existing authorized GitHub connection. New GitHub signup and organization-specific policies remain separate cases.

| Release record | Verified value |
|---|---|
| Public default branch before release | `66e7e0c0ab996c128bbec0f1f0b3dd38c9ace183` |
| Candidate commit | `a41cc232762019e024d79a106a56519c68228fe1` |
| Candidate tree | `636a20a91a9f6e65496360ca9687492339788c6b` |
| Reviewed Git bundle SHA-256 | `82c3e27c965e4566824df812eaa9c4a8314143ddfa30889e13619ce2f1bec351` |

### Results on the fresh installation

| UTC on December 2 | Check | Result |
|---|---|---|
| 23:01:13 | Publish and read back default branch | PASS. Public main and tree matched the recorded candidate. |
| By 23:04:13 | Free plan, public wizard and saved credential | PASS. Current plan showed Free. Selected one new private copy, Worker and stores. Original and permanent passwords saved separately and retrieved before the single submission. |
| 23:04:20–23:04:32 | Provision and copy | PASS. New database created, private GitHub repository created at 23:04:22, then Cloudflare started the build. All 126 tracked source paths checked; only project and storage identity fields differed. |
| 23:04:32–23:07:30 | Clone, dependency install, build, deploy and readback | PASS. First build succeeded, zero dependency findings. Version created at 23:05:34. All eight database migrations applied. D1, KV and login Durable Object all differed from three retained rehearsals. Initial readback had zero accounts and zero setup checkpoints. |
| 23:07:54 | First Administrator setup | PASS. Opened the address printed by the build and used the saved original password in the browser. The form reported **Administrator created**. |
| 23:08:19–23:09:07 | Staff login, Gallery and setup closure | PASS. Separate login with permanent credentials reached the empty Gallery with New Apartment and Manage staff accounts. Reopening setup redirected to staff. Anonymous dashboard access returned 401. D1 showed one installation, one Administrator, and no photos, tours or invitations. |
| 23:09:50 | Cloudflare dashboard shortcut | PASS. After refreshing the Worker overview, **Visit** opened the same staff site and a separate browser-tab sign-in reached the Gallery. |

**Decision:** GO for a guided synthetic agency pilot. The public release and the new test installation were the only deployment targets in this run. No manual repair, alternate deploy, recovery enrollment or permission change was needed. Keep the build evidence and the private test installation.

### Procedure used

1. Recheck public main and the candidate tree. Stop on drift. Fast-forward the public template to the exact candidate. Read back its default commit and tree. Verify the [official Deploy button](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FLevelTwo360%2Fleveltwo360-cloudflare-template) selects that repository.
2. Open that button. Confirm the intended account is on Workers Free. Use the normal GitHub connection and let the wizard create one **new private copy** with a unique name. Choose a new Worker and new D1 and KV stores; keep the login Durable Object local to it. Stop if the wizard requests payment, wider access, or reuse of a site or store.
3. Before clicking **Deploy**, generate the temporary password, save it in approved secure storage, and verify it can be retrieved. Enter that same value in the deployment form. Keep the permanent Administrator password separate. Keep both out of the test notes, screenshots, Git and chat.
4. Submit once. Verify the private copy contains the reviewed source and the private default branch has a commit. Record the build ID and the outcome of clone, dependency installation, asset build, migrations, and Worker deployment. Record the active version. Verify the new D1, KV and login bindings belong to this Worker and differ from the retained sites; keep private identifiers in the operator record.
5. Choose **Visit**. Confirm the new site presents first Administrator setup. Enter the original saved temporary password within the setup window. Create one synthetic Administrator and sign in with its permanent password. Confirm that the signed-in **Apartment Gallery** appears on this same origin. Reopen the site and confirm setup is closed. Record only the outcome and safe evidence.
6. Mark the gate passed only if steps 1–5 succeeded together. If a step fails, record the first error and stages not reached, keep the test resources, and hold agency invitations. Record any provider retry as a separate attempt. A repaired repository, manual migration, direct deployment or owner recovery does not qualify as a clean first run.

The scope is synthetic installation acceptance. Permission to use real apartment photographs, staff access and backup arrangements remain agency decisions.
