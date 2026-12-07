# V5.3 evidence store plan

**Version:** v1.0-draft-for-signature · **Date:** 2026-12-07
**Status:** signature-ready draft for user sign-off. **Owner:** PM (V5.3 gate). **Operator:** EM-coordinated worker at session time.
**Sources:** VALIDATION.md section 0 (evidence per user); `docs/decisions/2026-12-07-V5.3-session-scheduling.md` (consent, recordings and artefacts); V53-RECRUITMENT-DRAFT.md sections 3-4; `docs/evidence/2026-12-07/staging-password-auth.md`.
**No evidence exists yet.** No session has run. Nothing here is in force until the user approves it.

Sign-off markers: **[USER/LEGAL SIGN-OFF REQUIRED]** = a legal term that is not approved. **[USER SIGN-OFF]** = an operational choice awaiting the user's decision.

## 1. Principles

1. Pseudonymous by default: cohort IDs, never names, in the evidence tree.
2. One store per cohort, one owner, named access.
3. Collect the minimum: no credentials, no unrelated screen content, no FIN-16.
4. Private by default: nothing raw enters the public repo.
5. Retain with a date and delete with a record.

## 2. Identity model

| ID | Meaning | Where it lives |
|---|---|---|
| `V53-W01` | One firm workspace | Private registry only |
| `V53-P01-CAP` | Capture participant at workspace 01 | Evidence tree and cohort docs |
| `V53-P01-GR` | GR participant at workspace 01 | Evidence tree and cohort docs |

- IDs are assigned in recruitment order and never reused.
- The mapping registry has one row per participant: cohort ID, seat, firm, name, work email, workspace slug, account user id, handover date, rotation date, close date, consent version.
- The registry holds no password and no hash.
- The registry lives in the operator's password manager or an encrypted vault, separate from the evidence tree.
- The registry is destroyed within 5 business days after the final report is accepted.

## 3. Store location, provider and jurisdiction

### 3.1 Options considered

| Option | What it is | Pros | Cons |
|---|---|---|---|
| A. Encrypted local volume plus encrypted R2 backup | Primary copy on an encrypted disk; versioned backup in a private R2 bucket | Local processing, no third-party analytics, recoverable | Two places to protect; backup is still hosted |
| B. Private R2 bucket only | All artefacts in a private bucket | Central access control and versions | Every read needs network access; local working copies still appear |
| C. Managed research repository | A hosted research tool | Built-in redaction and sharing | New hosted processing and a new vendor; needs a privacy review |

### 3.2 E1 - Store location and provider (concrete proposal)

- **Primary:** an APFS-encrypted disk image on the session lead's Mac (FileVault on), mounted only while working.
- **Backup:** the private R2 bucket `civicsignal-v53-evidence` in the CHS Cloudflare account, with versioning on, no public access and no lifecycle expiry. Objects are encrypted client-side with `age` before upload; the bucket only ever holds ciphertext.
- **Key custody:** the `age` private key lives in the operator's password manager; a sealed recovery copy goes to the user (gate owner); the public key is recorded in the store.
- **Access path:** scoped R2 API tokens per person, never the account-global key.
- **No CDN, no custom domain, no public bucket policy.**
- **Recommendation:** adopt option A.
- [ ] **[USER SIGN-OFF]** E1 approved as written, or amended to: ______________________________

### 3.3 E1b - Jurisdiction (concrete proposal)

- R2 has no Canadian jurisdiction. The encrypted backup is stored in R2's default North American location.
- Because the backup is ciphertext and file names are cohort IDs, the recommendation is to allow the encrypted backup outside Canada.
- If the user requires Canada-only storage, replace the R2 backup with a second encrypted disk held in Canada. That loses off-site recovery.
- **Recommendation:** allow the encrypted backup; keep every unencrypted copy on the session lead's Mac.
- [ ] **[USER SIGN-OFF]** E1b approved: encrypted backup may leave Canada. Or: Canada-only required, use a second Canadian disk.
- **[USER/LEGAL SIGN-OFF REQUIRED]** Jurisdiction and cross-border storage are legal terms.

### 3.4 Proposed layout

```text
V53/
  _cohort/
    appendix-a-chain-record.md
    threshold-freeze-attestation.md
    buyer-intake-notes.md
    buyer-close-notes.md
    session-log.md
    access-log.md
    redaction-log.md
    close-report.md
    deletion-records.md
  V53-P01-CAP/
    consent/
    recordings/
    transcript/
    notes/
    timing/
    factcheck/
    counterfactual/
    logs/
  V53-P01-GR/
    ...
```

- File names use the cohort ID, the UTC date and the artefact class, for example `V53-P01-CAP_2026-12-10_A5_timing.csv`.
- No file name contains a person's name, a firm name or an email address.
- The mapping registry is not inside this tree.

## 4. Artefact classes

The table is closed: the study records these classes and nothing else.

| Class | Artefact | Per | Format | Source |
|---|---|---|---|---|
| A1 | Signed consent | Participant | PDF or scan | Consent note |
| A2 | Screen recording | Participant | MP4 | Session capture |
| A3 | Audio recording | Participant | WAV or M4A | Session capture |
| A4 | Facilitator notes | Participant | Markdown | Observer / scribe |
| A5 | Timing sheet | Participant | CSV | Observer / scribe |
| A6 | Fact-check table | Participant | CSV | Observer / scribe |
| A7 | Counterfactual answers | Participant | Markdown | Session lead |
| A8 | Product event logs (action, watch, brief) | Participant | CSV | Product export |
| A9 | Per-session log | Session | Markdown | Session lead |
| A10 | Buyer notes | Cohort | Markdown | Buyer interviewer |
| B1 | Appendix A chain record | Cohort | Markdown | Session lead |
| B2 | Threshold-freeze attestation | Cohort | Markdown | PM |
| B3 | Buyer intake notes | Cohort | Markdown | Buyer interviewer |
| B4 | Buyer close notes | Cohort | Markdown | Buyer interviewer |
| B5 | Cohort session log | Cohort | Markdown | Session lead |
| B6 | 3-chain dated brief | Cohort | URL plus PDF | GR participant |
| B7 | Final report | Cohort | Markdown | PM |
| B8 | Access log | Cohort | Markdown | Operator |
| B9 | Deletion records | Cohort | Markdown | Operator |
| B10 | Redaction log | Cohort | Markdown | Session lead |
| X1 | Mapping registry | Outside the tree | Vault item | Operator |

## 5. Access control

### E2 - Access matrix (concrete proposal)

| Role | Raw recording (A2, A3) | Derived artefacts (A4-A9) | Consent (A1) | Mapping key (X1) |
|---|---|---|---|---|
| Session lead | Read | Read, write | Read | Read |
| Observer / scribe | None | Write own artefacts | None | None |
| PM (gate owner) | Read | Read | Read | None |
| Buyer interviewer | None | Buyer notes only | None | None |
| Operator | Write during session, then none | Write during session, then none | Write during intake, then none | Read and write |
| Anyone else | None | None | None | None |

- Access is by named account with MFA. No shared login.
- The local volume is encrypted at rest; the R2 bucket is private and versioned.
- The access list is reviewed before session one and at close.
- Access is revoked within one business day of close or role change.
- A read-only export is the only way to share outside the roles.
- The access log (B8) records who copied or exported what and when; R2 access is also visible in the Cloudflare audit log.
- **Recommendation:** adopt this matrix, with raw recordings readable by the session lead and the PM only.
- [ ] **[USER SIGN-OFF]** E2 approved as written, or amended to: ______________________________

## 6. What is recorded and what is not

**Recorded, with consent:** the shared screen (A2), the participant's spoken think-aloud (A3), facilitator notes (A4), task timing (A5), fact-check rows (A6), counterfactual answers (A7), product event logs (A8), the per-session log (A9), and buyer interview notes (A10).

**Never recorded or stored:**
- Passwords, one-time passwords, credential hashes, session tokens, cookies.
- Email contents, unrelated browser tabs, notifications or desktop windows.
- Another firm's workspace data.
- FIN-16 proactive-contract rows, values, citations or totals.
- Video of the participant.
- The participant's name or email inside the evidence tree.

## 7. Redaction rules

### 7.1 Before the session

- Ask the participant to close unrelated applications, silence notifications and use a clean browser profile.
- Sign in to the staging account before recording starts, or pause the recording while a password is typed.
- Confirm the recording indicator and share one window, not the whole desktop, where possible.
- Record the pre-session checks in A9.

### 7.2 During the session

- Pause the recording if unrelated or third-party information appears. Note the pause time and reason in A9.
- Never narrate or type a credential while recording.
- If another firm's data appears, stop and report it; do not copy it.

### 7.3 After the session (within 1 business day)

1. Copy the raw file to the evidence volume and record its SHA-256 in A9.
2. Review the full recording. Mark every segment to redact: credential frames, unrelated windows, third-party names and client names.
3. Produce the redacted working copy: trim the start and end, blur the marked video regions, mute the marked audio segments, and strip metadata (`ffmpeg -map_metadata -1`).
4. Transcribe locally (for example whisper.cpp) or by hand. A hosted transcription service needs separate sign-off.
5. Redact other people's names, client names and third-party personal data from the transcript. Keep verbatim claims verbatim; redact identifiers only, never the meaning.
6. Rename every file to its cohort ID and class. Delete working copies from Downloads and the Desktop.
7. The PM checks the redacted copy before it enters the derived tree and records the check.
8. Append one row per file to the redaction log: file, segments redacted, reason, actor, date. Never copy the redacted content into the log.

- Verbatim quotes may be published only with the quote opt-in in the consent note.
- The raw recording stays in `recordings/` under the retention schedule; only the redacted copy is used for analysis.

## 8. Retention and deletion

### 8.1 E3 - Retention schedule (concrete proposal)

| Class | Proposed retention | Why |
|---|---|---|
| A2, A3 raw screen and audio | 90 days after the final report | Re-check a finding, then delete |
| Transcripts and redacted clips | 2 years | Audit trail for the report |
| A5-A8 timing, fact-check, counterfactual, logs | 2 years | Reproducibility |
| A1 consent forms | 3 years | Proof of consent |
| A10 buyer notes | 1 year | Low analytical value after close |
| X1 mapping key | Until the final report is accepted, then destroyed within 5 business days | Needed for withdrawal requests |
| B7 aggregate report | Indefinite, public | No personal data |

- **Recommendation:** adopt the table as written.
- [ ] **[USER SIGN-OFF]** E3 approved as written, or amended to: ______________________________
- **[USER/LEGAL SIGN-OFF REQUIRED]** Retention durations are legal terms.

### 8.2 Deletion timeline

The final report acceptance date is `R`.

| Trigger | Deadline |
|---|---|
| Withdrawal with a deletion request | 10 business days after the request |
| Cohort close (access revocation) | 1 business day |
| Mapping key (X1) | R + 5 business days |
| Raw recordings (A2, A3) | R + 90 days |
| Buyer notes (A10) | R + 1 year |
| Transcripts, clips, A5-A8 | R + 2 years |
| Consent forms (A1) | Signature + 3 years |
| Store destruction (volume and bucket) | After the last retention above; keep only B9 and the aggregate report |

### 8.3 Deletion procedure

1. Confirm the trigger date in the final report (B7) or the cohort session log (B5).
2. List the objects under the class prefix.
3. Delete the objects and every object version. On R2, delete the versions explicitly; on the local volume, delete the files.
4. Verify by listing the prefix again and recording zero objects.
5. Append to B9: date, class, prefix, count, method, actor. No content.
6. On an SSD, per-file deletion is best-effort; the final erasure is cryptographic when the volume key is destroyed at store destruction. Record that in B9.

- On withdrawal, delete the participant's artefacts within 10 business days, except A1 and any published aggregate.
- A deletion record is kept indefinitely; it contains metadata only.

## 9. Risks and mitigations

| Risk | Mitigation |
|---|---|
| A shared screen exposes unrelated data | Clean profile, window share, pause and redact |
| Re-identification from a small cohort | Cohort IDs, opt-in quotes, redact identifiers |
| Loss of evidence | Two copies, one encrypted backup, checksum on write |
| Unauthorized access | Named accounts, MFA, least privilege, access log, revoke at close |
| A hosted tool moves data outside Canada | Default to local processing; sign-off before any hosted tool |
| Retention drift | A dated retention table, a close report, a deletion record |
| Credentials leak into evidence | Sign in before recording; pause for password entry; post-session check |

## 10. Open choices needing user sign-off

1. **E1/E1b:** store location, provider and jurisdiction (recommended: option A; encrypted backup may leave Canada).
2. **E2:** who may read raw recordings (recommended: session lead and PM only).
3. **E3:** retention duration for each class (recommended table in section 8.1).
4. Transcription tool: local only (recommended) or a hosted service.
5. Consent collection: e-signature, wet ink, or recorded verbal consent.
6. Mapping key holder and backup custodian.
7. Whether buyer interviews are recorded or notes-only.
8. Whether French sessions run, and who leads them.
9. Whether withdrawal deletes prior evidence by default.
10. When and how the evidence store is destroyed at project end.

## CHANGELOG

| Version | Date | Change |
|---|---|---|
| v1.0-draft-for-signature | 2026-12-07 | Signature-ready draft. Adds the version and changelog, concrete E1/E1b store and jurisdiction proposals, the E2 access matrix, the E3 retention and deletion timeline, the closed artefact-class table, and exact redaction and deletion procedures. |
| draft | 2026-12-07 | First draft from VALIDATION.md section 0 and the V5.3 session-scheduling decision. |
