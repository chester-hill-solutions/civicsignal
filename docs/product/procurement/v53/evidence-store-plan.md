# V5.3 evidence store plan - DRAFT

**Status:** draft for user sign-off, 2026-12-07.
**Owner:** PM (V5.3 gate). **Operator:** EM-coordinated worker at session time.
**Sources:** VALIDATION.md section 0 (evidence per user); `docs/decisions/2026-12-07-V5.3-session-scheduling.md` (consent, recordings and artefacts); V53-RECRUITMENT-DRAFT.md sections 3-4.
**No evidence exists yet.** No session has run. Nothing here is in force until the user approves it.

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
- The registry is destroyed when the final report is accepted.

## 3. Where artefacts live

### 3.1 Store options (open - user decides)

| Option | What it is | Pros | Cons |
|---|---|---|---|
| A. Encrypted local volume plus encrypted R2 backup | Primary copy on an encrypted disk; versioned backup in a private R2 bucket | Local processing, no third-party analytics, recoverable | Two places to protect; backup is still hosted |
| B. Private R2 bucket only | All artefacts in a private bucket | Central access control and versions | Every read needs network access; local working copies still appear |
| C. Managed research repository | A hosted research tool | Built-in redaction and sharing | New hosted processing and a new vendor; needs a privacy review |

**Recommendation:** A, with the R2 bucket encrypted client-side and in a Canadian jurisdiction if the user requires it.
The location, provider and jurisdiction need user sign-off.

### 3.2 Proposed layout

```text
V53/
  _cohort/
    appendix-a-chain-record.md
    threshold-freeze-attestation.md
    buyer-intake-notes.md
    buyer-close-notes.md
    session-log.md
    close-report.md
  V53-P01-CAP/
    consent/
    recordings/
    notes/
    timing/
    factcheck/
    counterfactual/
    logs/
  V53-P01-GR/
    ...
```

- File names use the cohort ID and a date, for example `V53-P01-CAP_2026-12-10_timing.csv`.
- No file name contains a person's name, a firm name or an email address.
- The mapping registry is not inside this tree.

## 4. Artefact inventory

| Artefact | Per | Format | Source |
|---|---|---|---|
| Signed consent | Participant | PDF or scan | Consent note |
| Screen recording | Participant | Video | Session capture |
| Audio recording | Participant | Audio | Session capture |
| Facilitator notes | Participant | Markdown | Observer / scribe |
| Timing sheet | Participant | CSV or Markdown | Observer / scribe |
| Fact-check table | Participant | CSV or Markdown | Observer / scribe |
| Counterfactual answers | Participant | Markdown | Session lead |
| Action log | Participant | CSV | Product export |
| Watch-event log | Participant | CSV | Product export |
| Brief-use log | Participant | CSV | Product export |
| Appendix A chain record | Cohort | Markdown | Session lead |
| Threshold-freeze attestation | Cohort | Markdown | PM |
| Buyer intake and close notes | Cohort | Markdown | Buyer interviewer |
| 3-chain dated brief | Cohort | URL plus PDF | GR participant |
| Final report | Cohort | Markdown | PM |

## 5. Access control

| Role | Raw recording | Derived artefacts | Consent | Mapping key |
|---|---|---|---|---|
| Session lead | Read | Read, write | Read | Read |
| Observer / scribe | None | Write own artefacts | None | None |
| PM (gate owner) | Read | Read | Read | None |
| Buyer interviewer | None | Buyer notes only | None | None |
| Operator | Write during session, then none | Write during session, then none | Write during intake, then none | Read and write |
| Anyone else | None | None | None | None |

- Access is by named account with MFA. No shared login.
- The store is encrypted at rest.
- The access list is reviewed before session one and at close.
- Access is revoked within one business day of close or role change.
- A read-only export is the only way to share outside the roles.
- A simple access log records who copied or exported what and when.

This matrix is a proposal and needs user sign-off.

## 6. What is recorded and what is not

**Recorded, with consent:** the shared screen, the participant's spoken think-aloud, the facilitator's notes, the task timing, the fact-check rows, the counterfactual answers, the product event logs, brief use, and buyer interview notes.

**Never recorded or stored:**
- Passwords, one-time passwords, credential hashes, session tokens, cookies.
- Email contents, unrelated browser tabs, notifications or desktop windows.
- Another firm's workspace data.
- FIN-16 proactive-contract rows, values, citations or totals.
- Video of the participant.
- The participant's name or email inside the evidence tree.

## 7. Redaction rules

### Before the session

- Ask the participant to close unrelated applications, silence notifications and use a clean browser profile.
- Sign in to the staging account before recording starts, or pause the recording while a password is typed.
- Confirm the recording indicator and what is shared (one window, not the whole desktop, where possible).

### During the session

- Pause the recording if unrelated or third-party information appears. Note the pause and its reason.
- Never narrate or type a credential while recording.
- If another firm's data appears, stop and report it; do not copy it.

### After the session

- Review the recording before filing it.
- Trim the start and end, mute or blur unrelated segments, and remove any credential frame.
- Strip metadata from exported files (`ffmpeg -map_metadata -1` for media).
- Rename every file to its cohort ID.
- Transcribe locally or under an approved tool. A hosted transcription service needs sign-off.
- Redact other people's names, client names and any third-party personal data from quotes.
- Keep verbatim claims verbatim; redact only identifiers, never the meaning.

## 8. Retention and deletion

| Class | Proposed retention | Why |
|---|---|---|
| Raw screen and audio | 90 days after the final report | Re-check a finding, then delete |
| Transcripts and redacted clips | 2 years | Audit trail for the report |
| Timing, fact-check, counterfactual, logs | 2 years | Reproducibility |
| Consent forms | 3 years | Proof of consent |
| Buyer notes | 1 year | Low analytical value after close |
| Mapping key | Until final report accepted | Needed for withdrawal requests |
| Aggregate report | Indefinite, public | No personal data |

Every duration needs user sign-off. The user may lengthen or shorten any row.

- On withdrawal with a deletion request, delete the participant's artefacts within 10 business days, except the consent record and any published aggregate.
- At the end of retention, delete all object versions and keep a deletion record: date, scope, count, no content.
- Verify deletion by listing the prefix and recording zero objects.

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

1. Store location and provider (option A, B or C), and the jurisdiction.
2. Whether recordings may leave Canada.
3. Retention duration for each class in section 8.
4. Who may read raw recordings: the proposed matrix in section 5.
5. Whether audio is required or waivable.
6. Whether to use local or hosted transcription, and which tool.
7. Whether verbatim quotes may be published with quote opt-in.
8. How consent is collected: e-signature, wet ink, or recorded verbal consent.
9. Who holds the mapping key, and the backup custodian.
10. Whether buyer interviews are recorded or notes-only.
11. Whether French sessions run, and who leads them.
12. Whether withdrawal deletes prior evidence by default.
13. When and how the evidence store is destroyed at project end.