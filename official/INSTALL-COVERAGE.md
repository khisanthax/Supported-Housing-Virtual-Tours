# First-install evidence for PR #58

The release gate is one uninterrupted chain of evidence from the official button to a signed-in Gallery. A successful retry on an enrolled site cannot exercise first enrollment. Cloudflare owns the GitHub consent, copy and clone screens. Our code first runs after cloning.

| # | Failure to consider | Local or simulated evidence | Actual hosted evidence and remaining gap |
|---|---|---|---|
| 1 | First-time GitHub user | No local substitute for consent | An existing user connected. A brand-new user and account onboarding have not been tested. |
| 2 | Limited GitHub access | Guide describes asking the repository owner for access to the intended copy | The empty destination failed at clone. Its exact GitHub App grant at failure is unknown. Restricted-user consent remains untested. |
| 3 | Organization repositories | Copy checker works from committed Git trees regardless of owner | The source template is organization-owned. Creating the **destination** under a restricted organization or SSO policy remains untested. |
| 4 | Empty destination | An empty branch fails the copy check | A real clone failed before install. A later new private destination contained the template. The old copy cannot be fixed by changing Worker code. |
| 5 | Partial or interrupted copy | Missing, changed and extra files fail. A provider-only package name change passes. The checker is an operator tool and cannot run in advance of Cloudflare’s clone. | The real button copied the application and changed the package name and configuration. No live copy interruption was forced. |
| 6 | Cloudflare creates a placeholder | Tests check the dashboard fingerprint, bindings and history. Changed stubs stop before migration. | Initial rejection, followed by verified bootstrap on the same disposable site. Initial-build and retry IDs below. |
| 7 | Missing temporary password | Missing secret denies enrollment. An unexpected existing Worker binding inventory stops deployment. | Secret binding observed. A fresh hosted install deliberately omitting the secret was not attempted. |
| 8 | Wrong or expired temporary password | Wrong input, expired database window and unchanged deadline on migration replay are tested. | Original value was lost. Its use on a fresh deployed candidate is **unverified**. |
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
| 21 | Owner loses setup password | Owner code is checked independently and cannot reopen a claimed site. | **Recovery path passed**. Owner recovery followed by sign-in and Gallery did not test the original setup password. |
| 22 | Interrupted owner recovery | Atomic enrollment, missing/incorrect/expired credentials, cross-origin and repeat attempts covered. Reopen the same site to see if setup completed. | Recovery succeeded on the rehearsal site. No mid-request interruption of a hosted recovery credential change was forced. |
| 23 | Guest cleanup returns 503 | Worker and private-object gate tests distinguish state-read failure, unfinished setup and maintenance. Service resumes when a good state read returns. Repeat authorized revoke leaves share revision unchanged. | The failed request was a **staff** invitation DELETE. Its response came from our installation gate; the inner hop and underlying cause were not captured. Subsequent hosted revocation passed. |
| 24 | Backup or restore after a partial install | Unclaimed source, missing barrier, absent photo, wrong digest/key, wrong target/storage and interrupted transfer fail safely. The same verified restore can resume. Restore preserves photos and staff permissions, puts tours in draft and revokes old invitations. | Existing hosted six-room apartment export and restore passed. Older full-installation rehearsals are separate. No new live corruption or half-installed restore was induced. |

## Build evidence

| Cloudflare build | What it demonstrates |
|---|---|
| `6634c81a-c1be-44ca-a73e-4b77f24deffe` | Actual public button created a populated private repository, cloned it, installed dependencies and built assets. Original guard stopped before bootstrap. |
| `c9afe736-512e-4bd7-8a5d-10ce9c3dc355` | Retry exposed Cloudflare's minimum KV list size. |
| `59a77495-8630-43ff-ac58-aea3c3c99e65` | Corrected private build bootstrapped the site. Active version `1019c606-b873-403d-9a7f-865918185a3b`. Owner recovery subsequently reached the Gallery. |
| `7d6f5c8a-0506-4ca6-ac4c-8b1045f7561a` | Guarded update of the existing site, version `0160e3fa-5beb-4ecb-b19d-53f9d69a0981`. Two apartments, six restored JPEGs, guest isolation and ten doorway directions checked. |

## If invitation cleanup fails again

Treat the invitation as potentially active. Refresh its status while signed in. If it is active, retry revocation on that same invitation. Confirm **Revoked** and try the previous guest session. If that guest can still open the tour, pause sharing and contact the site owner.

For the owner, record UTC time, HTTP method, route **pattern**, build/version, status, Cloudflare Ray ID, and the response headers `X-Error-Code` and `X-Install-Gate` if present. Omit cookies, invitation URLs, tokens, photographs, and passwords. The previous JSON matched the installation gate at both hops. The maintenance response used different wording. The historical D1 evidence does not distinguish a failed read from an unclaimed state at the responding hop or establish a deployment propagation issue. Do not rotate secrets, change bindings or run setup in response to that error alone.

## Final button test

Use a new private source copy and new independent storage on Workers Free once authorized. Record the public default revision, copied commit, build ID, storage identities privately, and active version. Save the original temporary password in an approved password manager before submitting. Follow the normal button and build, use **Visit**, enroll with that password, sign in and confirm the Gallery. Do not repair this run manually or substitute recovery. Keep the test site and its evidence. GitHub first-time onboarding and organization-specific restrictions must be checked in the agency’s own account if applicable.
