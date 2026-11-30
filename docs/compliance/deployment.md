# Secure deployment checklist

**Phase 2 review.** The original audit below describes earlier revisions. Use the [agency safety check](agency-packet.md) and [current technical evidence](evidence.md#phase-2-verification) for the remediation branch.

**Owner:** agency IT lead. **First deployment:** one installation for one agency, with invented content until sign-off. Use the current [agency installation guide](../../official/README.md) and record release and operator evidence in a restricted agency folder. The public template and project pilot branch differ. These are operator verification steps for an approved environment.

## Before provisioning

- [ ] Name a primary and alternate owner for the agency’s hosting, source control, recovery keys and software administration. Enroll provider-account MFA, store recovery codes under agency control and test alternate access.
- [ ] Confirm eligible license, data classification, funding/contract restrictions, provider terms, acceptable processing locations, support access and lawful premises photography. Record counsel’s agreement decision.
- [ ] Pin the reviewed source revision, license, dependency lockfile, vendor bundle hashes and migration set. The reviewed public template has seven migrations; the reviewed recovery candidate adds an eighth. Record which is approved. The candidate pins the active storage target during maintenance and guards staged updates. The public template predates those checks. On that version independently reconcile the active and latest bindings before any backup, restore or upgrade, and stop if they differ.
- [ ] Use a private agency deployment repository, tightly scoped GitHub integration and deployment credentials. Check repository visibility, build logs, branch protections or equivalent reviewed promotion. Keep production data and live configuration out of source.
- [ ] Make an isolation worksheet for agency, test and recovery environments. Identify owners and **distinct** Worker, D1, photo namespace, private object and keys for each. Keep identifiers and account screenshots private.

## Before admitting staff

- [ ] Compare effective bindings and secrets of the staged release against the worksheet and active deployment before traffic. Confirm HTTPS, canonical origin, previews off and absence of unknown bindings, public object exposure, external support or analytics.
- [ ] Verify official password mode and server-enforced permissions. Use a unique temporary setup key through the provider’s secret field, finish enrollment within its window, confirm completed setup cannot be reopened and retire staging secrets according to the guide. Prove retained administrator recovery.
- [ ] Limit Cloudflare, Git, database, photo access and recovery privileges to named operators. Confirm provider encryption and TLS, plan limits, backup windows and any contractual region requirement. Record actual provider/edge logging fields, retention and access.
- [ ] Create individual accounts. The default Staff configuration can view all apartments. Assign selected units first, remove authoring, publishing, sharing and backup capabilities beyond each job. Test a separate scoped account, then disable it and confirm denial.
- [ ] Verify signed-out staff/API and image denial, current staff scope, one authorized guest photo, denial on an unrelated agency test installation and denial after revocation from the previously signed-in browser. Check private responses and browser caches using synthetic content only.
- [ ] Use managed encrypted devices with screen lock, separate user profiles and controlled sync. For initial real-unit use, prohibit offline downloads. If IT requires a technical offline block, verify it at the server or managed access layer before launch. A hidden menu is insufficient.

## Rehearse operation and handover

- [ ] Generate synthetic marked and clean panoramas. Exercise regular upload, replace and any allowed ZIP/import paths. Inspect the actual exported or served output, title, room labels, visitor manifest and thumbnail. Restrict untrusted backup imports.
- [ ] Prove unpublish, revoke, remove, post-grace cleanup and file deletion on disposable content. On reviewed builds the Gallery cleanup button fails. Record the fixed version or the approved, witnessed operator procedure and residual retention schedule.
- [ ] Have the alternate operator create and verify an encrypted full backup, store key separately and recover to a fresh isolated target. Check image bytes, roles, scopes and session denial. Reconcile invitations and withdrawals before making restored content available. Record actual recovery time and the oldest acceptable backup.
- [ ] Choose low-volume diagnostics, restrict exports, define daily review and on-call escalation. Rehearse one permission change and one incident. Check service limits and define a manual viewing fallback.
- [ ] Before each update verify pre-update backup, exact source, actual bindings, migration compatibility, tests in isolation, authorized promotion and safe rollback. A previous Worker version cannot by itself restore data. Review release and dependency advisories on an ongoing schedule.

**IT handover record:** approved version and date, owner and alternate, secure evidence reference, test results, known exceptions and expiry, recovery receipt, incident drill and approval date. Send only the decision and any unresolved restrictions to the sponsor. [Pilot decision record](pilot.md)
