# V5.3 consent note

**Version:** v1.0-draft-for-signature · **Date:** 2026-12-07
**Status:** signature-ready draft for the user and legal counsel. No participant has been contacted.
**Owner:** PM (V5.3 gate). **Prepared by:** V53-9 wave worker.
**Sources:** VALIDATION.md sections 0-5 and Appendix B; `docs/decisions/2026-12-07-V5.3-session-scheduling.md`; `docs/evidence/2026-12-07/staging-password-auth.md`.
**Companion documents:** `participant-one-pager.md`, `evidence-store-plan.md`, `provisioning-checklist.md`.

Every clause marked **[USER/LEGAL SIGN-OFF REQUIRED]** is a proposal, not an approved term.
Every operational choice marked **[USER SIGN-OFF]** is a concrete proposal with a recommendation; it is not decided until the user signs.
The user owns the legal decisions. Counsel must approve this note before any participant sees it.
This note has no force until the signature block in section 13 is complete.

## 1. The study in plain language

CivicSignal is testing a DND procurement monitoring product (milestone M1).
The study asks whether the product serves a capture seat and a government-relations (GR) seat.
It is a falsification exercise: it can show that a seat is not served, not that demand exists.

Participation is voluntary. You may decline or stop at any time.
**[USER/LEGAL SIGN-OFF REQUIRED]**

## 2. What you would do

| Seat | Session | Follow-up | Observation window |
|---|---|---|---|
| Capture | One 75-minute moderated session, think-aloud, five tasks | None beyond observation | Three weeks, watch visits on 4 of 5 weekdays |
| GR | One 45-minute moderated session, think-aloud | Use the brief in a real meeting within five business days | Three weeks, weekly return |

- Sessions are remote video with screen sharing, over Google Meet. No travel is required.
- Sessions run in English. French sessions are optional and need a French-capable lead or a named interpreter.
  **[USER/LEGAL SIGN-OFF REQUIRED]**
- The economic buyer may be interviewed at intake and at close. The buyer is not a test subject.
  **[USER/LEGAL SIGN-OFF REQUIRED]**
- There is no cash incentive. Firms receive free cohort access and a findings briefing.
  **[USER/LEGAL SIGN-OFF REQUIRED]**

## 3. What we record

The list below is closed. Nothing outside these classes is recorded or stored.

| Class | Artefact | Format | What it contains | Required or optional |
|---|---|---|---|---|
| A1 | Signed consent | PDF (e-signature or scan) | This note, signed | Required |
| A2 | Screen recording | MP4 (H.264) | The one shared window for the session | Required |
| A3 | Audio recording | WAV or M4A | Your spoken think-aloud | Required by default; a waiver is possible but may make the session non-scoreable |
| A4 | Facilitator notes | Markdown | Observations, hesitation, verbatim quotes | Required |
| A5 | Timing sheet | CSV | UTC start and end, elapsed mm:ss per task, break codes | Required |
| A6 | Fact-check table | CSV | Each stated fact against an official source, with a verdict | Required |
| A7 | Counterfactual answers | Markdown | Your answer after each task | Required |
| A8 | Product event logs | CSV | Action, watch-event and brief-use events | Required |
| A9 | Per-session log | Markdown | Operator checks, recording pauses and their reasons, incidents | Required |
| A10 | Buyer notes | Markdown | Intake and close interview notes | Optional to the study; notes only |

- No video of you is recorded. **[USER/LEGAL SIGN-OFF REQUIRED]**
- We do not record passwords, one-time passwords, session tokens, email contents, or unrelated desktop content. Section 6 gives the never-record list.

### C1. Recording tool and retention (concrete proposal)

- **Tool:** OBS Studio, local recording only, on the session lead's Mac. The call runs on Google Meet with its recording feature off. Fallback: macOS QuickTime Player screen recording.
- **Output:** one screen track and one microphone track, written directly to the encrypted evidence volume. No cloud recording and no cloud transcription.
- **Retention:** raw recordings (A2, A3) are deleted 90 days after the final report is accepted. The full schedule is in section 8 and in `evidence-store-plan.md` section 8.
- **Recommendation:** approve C1.
- [ ] **[USER SIGN-OFF]** C1 approved as written, or amended to: ______________________________

## 4. How evidence is stored

- Evidence is stored under a cohort ID such as `V53-P01-CAP`, never under your name or your firm's name in the public repo.
  **[USER/LEGAL SIGN-OFF REQUIRED]**
- The operator holds a private mapping from cohort ID to your name, firm and account in a password manager or encrypted vault, separate from the evidence.
  **[USER/LEGAL SIGN-OFF REQUIRED]**
- Evidence lives in the V5.3 evidence store: an encrypted local volume plus a client-side encrypted private backup (recommended option A in `evidence-store-plan.md`). It is not published.
  **[USER/LEGAL SIGN-OFF REQUIRED]**
- Only named study roles can read it, and access is removed at close. Section 9 gives the exact matrix.
  **[USER/LEGAL SIGN-OFF REQUIRED]**
- The public output is aggregate findings with no personal data.
  **[USER/LEGAL SIGN-OFF REQUIRED]**

## 5. What is optional

- Audio recording: you may decline audio; the session then runs notes-only and may not count as a completed user.
  **[USER/LEGAL SIGN-OFF REQUIRED]**
- Verbatim quotes in the findings: only with the separate quote opt-in below. Otherwise quotes are paraphrased or not used.
  **[USER/LEGAL SIGN-OFF REQUIRED]**
- Buyer interview: separate and notes only.
  **[USER/LEGAL SIGN-OFF REQUIRED]**
- French session: only if offered and requested.
  **[USER/LEGAL SIGN-OFF REQUIRED]**
- The findings briefing at close.
  **[USER/LEGAL SIGN-OFF REQUIRED]**

## 6. What we never record or store

- Passwords, one-time passwords or credential hashes.
- Session tokens or cookies.
- Email contents or unrelated browser windows, tabs or notifications.
- Another firm's workspace data.
- FIN-16 proactive-contract rows, values, citations or totals.
- Video of the participant.
- Anything not needed for the study.

## 7. Withdrawal

- You may withdraw at any time, in the session or after it, by telling the session lead or the cohort contact.
  **[USER/LEGAL SIGN-OFF REQUIRED]**
- Withdrawal has no penalty and does not change your firm's product access during the cohort.
  **[USER/LEGAL SIGN-OFF REQUIRED]**
- By default, evidence collected before withdrawal is kept under the retention schedule. You may instead request deletion, and we delete it within 10 business days, except the consent record kept as proof of consent and any aggregate finding already published.
  **[USER/LEGAL SIGN-OFF REQUIRED]**
- A withdrawn participant is reported as a dropout in intent-to-treat results, never silently excluded.

## 8. Retention and deletion (proposal)

| Evidence | Proposed retention | Deletion point |
|---|---|---|
| Raw screen and audio recordings (A2, A3) | 90 days after the final report | Day 90 after report acceptance |
| Transcripts and redacted clips | 2 years | 2 years after report acceptance |
| Timing, fact-check, counterfactual and product logs (A5, A6, A7, A8) | 2 years | 2 years after report acceptance |
| Consent forms (A1) | 3 years | 3 years after signature |
| Buyer notes (A10) | 1 year | 1 year after report acceptance |
| Mapping key | Until the final report is accepted, then destroyed | Within 5 business days of acceptance |
| Aggregate findings | Indefinite, public, no personal data | Not deleted |

Every row in this table requires sign-off. **[USER/LEGAL SIGN-OFF REQUIRED]**

Deletion timeline:

1. A withdrawal deletion request is actioned within **10 business days**.
2. Access for every study role is revoked within **1 business day** of cohort close.
3. The mapping key is destroyed within **5 business days** after the final report is accepted.
4. Raw recordings are deleted **90 days** after the final report is accepted.
5. Buyer notes are deleted **1 year** after the final report is accepted.
6. Transcripts, clips, timing, fact-check, counterfactual and logs are deleted **2 years** after the final report is accepted.
7. Consent forms are deleted **3 years** after signature.
8. Every deletion removes the object and all of its versions, is verified by listing the prefix and recording zero objects, and leaves a deletion record: date, scope and count, no content.

**[USER/LEGAL SIGN-OFF REQUIRED]**

## 9. Who can read it

| Role | Raw recording (A2, A3) | Derived notes and logs (A4-A9) | Consent (A1) | Mapping key |
|---|---|---|---|---|
| Session lead | Yes | Yes | Yes | Yes |
| Observer / scribe | No | Yes | No | No |
| PM (gate owner) | Yes | Yes | Yes | No |
| Buyer interviewer | No | Buyer notes only | No | No |
| Operator (account provisioning) | Write during the session only, then none | Write during the session only, then none | Write during intake only, then none | Read and write |
| Anyone else | No | No | No | No |

Raw recordings can be read only by the session lead and the PM. No one else, including the observer, the buyer interviewer and the operator, can read them after the session is filed.
This matrix is a proposal. **[USER/LEGAL SIGN-OFF REQUIRED]**

## 10. Risks you should know

- A shared screen can expose unrelated information. We ask you to close other applications, silence notifications and use a clean browser profile.
- The cohort is small, so an unusual quote could be recognizable even with a cohort ID. Quote publication is opt-in for that reason.
- Remote recording can fail. If it does, the session may be rescheduled rather than counted.
- No system is perfectly secure. We limit what is collected and who can read it.

## 11. Contact

`<SESSION LEAD CONTACT - USER TO FILL>` **[USER/LEGAL SIGN-OFF REQUIRED]**
`<PRIVACY CONTACT - USER TO FILL>` **[USER/LEGAL SIGN-OFF REQUIRED]**

## 12. Consent statement

I have read this note (version v1.0-draft-for-signature), had the chance to ask questions, and agree to take part.
I understand that participation is voluntary and that I can withdraw.
**[USER/LEGAL SIGN-OFF REQUIRED]**

- [ ] I consent to screen recording. **[USER/LEGAL SIGN-OFF REQUIRED]**
- [ ] I consent to audio recording. I may leave this unchecked. **[USER/LEGAL SIGN-OFF REQUIRED]**
- [ ] I consent to evidence storage under my cohort ID. **[USER/LEGAL SIGN-OFF REQUIRED]**
- [ ] I opt in to verbatim quotes attributed to my cohort ID. **[USER/LEGAL SIGN-OFF REQUIRED]**
- [ ] I opt in to the buyer interview. **[USER/LEGAL SIGN-OFF REQUIRED]**

## 13. Signatures

### 13.1 Participant

| Field | Value |
|---|---|
| Participant name | |
| Role | |
| Firm | |
| Cohort ID (operator fills) | |
| Consent note version | v1.0-draft-for-signature |
| Signature | |
| Date | |

### 13.2 Approval of this note (CivicSignal)

| Role | Name | Signature | Date | Version |
|---|---|---|---|---|
| User (CivicSignal) | | | | v1.0-draft-for-signature |
| Counsel | | | | v1.0-draft-for-signature |

**[USER/LEGAL SIGN-OFF REQUIRED]** This note is not final until both approval rows are signed.

## Open items for the user

1. Decide C1 (recording tool and retention).
2. Name the privacy contact and the session-lead contact.
3. Approve or replace each legal term marked above. Counsel review is required.
4. Decide whether audio is required or waivable.
5. Decide whether withdrawal deletes prior evidence by default.
6. Decide how consent is collected: e-signature, wet ink, or recorded verbal consent.

## CHANGELOG

| Version | Date | Change |
|---|---|---|
| v1.0-draft-for-signature | 2026-12-07 | Signature-ready draft. Adds the version and changelog, the closed artefact-class table (A1-A10), the C1 recording-tool proposal, the exact raw-recording access matrix, the retention and deletion timeline, and participant and approval signature blocks. Every legal marker remains open. |
| draft | 2026-12-07 | First draft from VALIDATION.md sections 0-5 and the V5.3 session-scheduling decision. |
