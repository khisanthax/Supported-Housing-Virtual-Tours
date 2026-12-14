# LevelTwo360 agency pilot review

**Current review build · 14 December 2026.** [Security verification](security-verification.md) supersedes earlier descriptions of staff removal, Gallery cleanup and offline grants. Use [lost device](lost-device.md), [retention and exit](disposal.md) and the [one-page IT guide](IT-reference.pdf). Prior field observations below are historical.

**Phase 2 review.** The original audit below describes earlier revisions. Use the [agency safety check](agency-packet.md) and [current technical evidence](evidence.md#phase-2-verification) for the remediation branch.

**Decision on 30 November 2026 — Ready with restrictions.** An agency can rehearse capture, editing, publishing, guided viewing, revocation and recovery with synthetic apartments on an isolated installation. **Hold real apartment photography and client-facing invitations until the agency closes the P0 gates below.** A vacant unit can still reveal a protected location. Leadership can authorize the narrow vacant-unit pilot after receiving the evidence in the checklist. This review grants no authority to use tenant records, PHI or confidential locations.

| What leadership needs to know | Decision evidence |
| --- | --- |
| Security posture | A single-agency Cloudflare installation has named accounts, server-side apartment permissions, private media and revocable guest sessions. 106 tests passed in the original audit. The current local run passed 129. The local Cloudflare acceptance suite restored encrypted data to a separate installation. |
| Immediate privacy exposure | Both original audit revisions returned embedded location data. Later releases added metadata cleaning. Names, street signs, views from windows, reflections, filenames and recipient messages can identify a unit or a household. Review must happen **before upload**, including private drafts. |
| Retention and access | Removing a tour withdraws access. Its bytes survive until maintenance. The original cleanup 400 was repaired. The ordinary Gallery path passed in local Chromium. A valid administrative maintenance request removed an eligible test image. History, backups and recipient copies have separate lifetimes. |
| Procurement and law | NY staff credentials can trigger SHIELD obligations even when tours contain no client information. HIPAA/HITECH, Part 2, NY clinical/HIV confidentiality and HMIS depend on the data, its origin and the operator’s role. Funded programs may also owe independent address-confidentiality and contract duties. |
| Next implementation phase | Recheck the shipped privacy controls, staff defaults and ZIP reader on the exact approved build. Have the agency witness isolation, deletion, restore and incident escalation on its exact release. |
| Pilot limits | One agency and one set of bindings. Named staff on managed devices. Staff-presented tours first. Use only agency-created, known-origin packages. Keep public galleries, outside support, pooled hosting and real-data offline downloads out of this pilot. |

**Release scope.** Application candidate `e42e4f8` on `codex/six-room-recovery` includes the existing deployment roadmap and recovery updates. The public agency template was independently checked at `7742731`. It has seven migrations versus eight on the candidate and predates the candidate’s active-storage checks for maintenance and staged updates. The default project branch `be04506` predates the agency roadmap. Review the exact revision the agency will install. A historical hosted rehearsal and a current local test each answer different questions. [Project baseline](https://github.com/khisanthax/Supported-Housing-Virtual-Tours/tree/e42e4f88577be50a01f9092d1b9b9a02040a9d40) · [Published template](https://github.com/khisanthax/leveltwo360-cloudflare-template/tree/774273166e49846c6a2e06dd1b00a35a824a93a4)

## Agency review packet

| Document | Intended reader and decision |
| --- | --- |
| [Security and privacy overview](overview.md) | Leadership and IT choose a hosting model and content boundary. |
| [Data inventory and flow diagram](inventory.md) | Privacy and IT trace information through storage, devices and recipients. |
| [Regulatory applicability assessment](applicability.md) | Counsel determines roles, contracts and permissible disclosures. |
| [Data ownership and retention policy](retention.md) | Records owner approves dates, holds, disposal and exceptions. |
| [Security incident response plan](incident.md) | Response leads coordinate immediate safety, containment and notice. |
| [Secure deployment checklist](deployment.md) | Installation owner captures private evidence of actual configuration. |
| [Agency pilot readiness checklist](pilot.md) | Sponsor records the go/no-go decision and evidence for each P0 gate. |
| [Acceptable use and privacy guidelines](acceptable-use.md) | Staff select, photograph, review and show units safely. |
| [Security and compliance FAQ](faq.md) | Procurement and staff answer common questions. |
| [Security remediation roadmap](remediation.md) | Product and agency owners sequence work and acceptance. |
| [Compliance and security matrix](matrix.md) | Reviewers trace requirements, severity, remediation and pilot conditions. |
| [Verification record](evidence.md) | Technical reviewers can distinguish current tests, source inspection, historical evidence and open questions. |

All policies and sign-off forms here are drafts. Record approvals, evidence, incident details and operational identifiers in the agency’s private system. The public project stores synthetic findings only.
