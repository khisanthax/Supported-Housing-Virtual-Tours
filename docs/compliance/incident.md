# Draft security incident response plan

For a missing device use the [response card and practice drill](lost-device.md). Testing used an isolated browser. Agency IT must verify managed lock and wipe on agency hardware.

**Phase 2 review.** The original audit below describes earlier revisions. Use the [agency safety check](agency-packet.md) and [current technical evidence](evidence.md#phase-2-verification) for the remediation branch.

A forwarded tour, a photo showing a resident, an exposed shelter location, a lost offline device or an unexpected agency appearing in a catalog should trigger this plan. Staff report suspected exposure immediately through the agency’s private on-call channel. If a location disclosure creates immediate physical danger, use the agency’s established emergency and resident-safety procedures at once.

## First hour

1. **Any staff member:** stop presenting, sharing or uploading the affected tour. Tell the on-call lead when it happened, what was observed and how to contact you. Use the unit code. Keep names, photos, invitation secrets and addresses out of public tickets.
2. **Incident lead:** open a restricted record, note discovery time/time zone, assign the IT lead, privacy officer and housing safety lead. Confirm the vendor/host contact and the shortest contractual reporting deadline. Coordinate any contact with a resident through trained agency staff.
3. **IT lead:** revoke relevant invitations, unpublish affected units, suspend implicated accounts/sessions and stop suspect builds or support grants as applicable. If isolation is uncertain, pause access to the affected installation. Restrict the original evidence and stop routine purging under the privacy officer’s direction. Never restore an old backup directly into service.
4. **Device/operations owner:** identify offline devices, mail recipients, QR printouts, saved files and other accessible copies. Apply agency device controls and seek deletion/confirmation where safe. Record which copies cannot yet be reached. Preserve what is needed for investigation before wiping.
5. **Privacy officer:** identify whose records, the program and data types, which installations, recipients, access rights, protections, ability to read and retrieve and available mitigation. Separate confirmed access from inference. A tour may expose a household even when no resident name appears.

## External notice decision

The privacy officer and counsel own this decision. Report to the agency immediately under the proposed pilot agreement. Preserve the discovery timeline, factual basis, deadlines, agency/controller vs vendor role, recipient, action and receipt. Review simultaneous duties and shorter contracts.

| Possible duty | Who acts and when |
| --- | --- |
| NY SHIELD | For qualifying private information, maintainer notifies owner immediately, with statutory outer limit of 30 days after discovery. Owner/licensee notifies affected NY residents expediently, without unreasonable delay and within 30 days, subject to statutory exceptions including qualifying law-enforcement delay. Notify AG, Department of State and State Police as applicable. DFS notice applies to entities covered by 23 NYCRR 500.1. Over 5,000 residents notified at once adds consumer reporting agencies. A narrow inadvertent authorized disclosure determination must be documented and retained 5 years, with AG submission within 10 days of determination if over 500 residents are involved. Covered entities notifying HHS under HIPAA/HITECH also notify NY AG within five business days under §899-aa(9). [Statute](https://www.nysenate.gov/legislation/laws/GBS/899-AA) · [NY AG](https://ag.ny.gov/resources/organizations/data-breach-reporting/shield-act) |
| HIPAA/HITECH, if applicable | BA notifies covered entity without unreasonable delay and no later than 60 days after discovery, subject to shorter agreements. Covered entity notifies individuals without unreasonable delay and no later than 60 days. Notify HHS within the applicable window (500 or more promptly, at latest 60 days from discovery, smaller breaches within 60 days after calendar year-end). Media notice applies when over 500 residents of a state or jurisdiction are affected. Document any exception or four-factor low-probability assessment. [HHS breach rule](https://www.hhs.gov/hipaa/for-professionals/breach-notification/index.html) |
| Part 2 | Escalate immediately to the affected Part 2 program. Its breach obligations for unsecured Part 2 records track HIPAA breach notification. Confirm recipient-specific duties, legal process and redisclosure restrictions with counsel before describing an incident externally. [HHS Part 2](https://www.hhs.gov/hipaa/part-2/index.html) |
| OMH, state IT, housing and grants | Check the signed incident clauses and the provider’s Part 524 classification and NIMRS/Justice Center duties where applicable. The example OMH Appendix F §4(d) requires reporting unauthorized uses/disclosures and incidents and gives a prompt, no-later-than-30-days BA breach notice to the covered entity. Verify the signed form’s section and deadline. CoC/ESG/VAWA and local funder safety procedures may require additional escalation. [OMH Appendix F](https://apps.omh.ny.gov/omhweb/spguidelines/non-grant-contracts/appendix-f.pdf) · [OMH NIMRS](https://omh.ny.gov/omhweb/dqm/bqi/nimrs/) · [State IT notification standard](https://its.ny.gov/notification-standard-certain-types-regulated-data) |

## Recovery and closure

IT checks safe bindings, access scopes, revocation, actual image denial and known-good versions on a fresh isolated target. Reapply withdrawals, account disables and link revocations that occurred after the backup. Housing lead confirms any occupant/location risk is controlled. Incident lead documents time restored and obtains explicit approval to reopen. Conduct a short lessons review within five working days of containment as a proposed agency target. Record who will correct the cause, by when, and what evidence closes the action.

**Before launch, fill in privately:** lead/alternate, 24-hour IT and vendor contacts, housing safety officer, privacy officer, counsel, applicable funder/program contacts and insurer, reporting system, authorized spokesperson and secure evidence location. Tabletop a misdirected invite and a lost device. Record response time, decisions and unresolved gaps.
