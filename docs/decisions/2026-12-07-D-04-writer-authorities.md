# D-04 writer-authority register and common maintenance interval

**Status:** register, 2026-12-07. It records the approved authority chain, the delegated operator roles and the common monthly maintenance interval. It does not bind production authority by itself: only the names confirmed in section 7 are authoritative, and a capture still needs an approved D-03 packet.

**Scope:** the stores captured by MP-04 - the D1 corpus and auth stores, the R2 corpus and weekly buckets, the Vectorize corpus index, the authorization and usage stores, and the snapshot workflow. Exact production bindings, schemas and sequence highwaters are reconfirmed privately before a window. This register carries no secrets.

## 1. Authority

| Authority | Holder | State | Decides |
| --- | --- | --- | --- |
| Accountable authority | User (`ladmin`) | **CONFIRMED 2026-12-07** | Named people, the monthly slot, the D-03 budget, and any exception to this register |
| Release engineer | Engineering Manager (EM) agent - session `ses_db13caa8bffeZD7P9tTmITxcPE` at writing | **APPROVED 2026-12-07** | Owns this register, the window and the capture packet; declares stop and abort; appoints the reconciler; authorizes resume after reconciliation |
| Operators | Delegated roles in section 2 | **DELEGATED; holder names unconfirmed** | Stop, drain, verify and restart the resources in their scope |

The EM is a role, not a person; a successor EM inherits the role even though the session changes. Operator authority is delegated to roles, and a role holder acts only in the scope assigned in section 2. Anything not delegated here returns to the accountable authority.

This register changes by pull request from the release engineer. A new name or a change to the slot, cap or escalation order takes effect only after the accountable authority confirms it.

## 2. Writer and operator register

### 2.1 Page order

The default page order for every resource is:

1. **P1** - primary operator for the resource.
2. **P2** - backup operator for the resource.
3. **P3** - release engineer (EM).
4. **P4** - accountable authority (`ladmin`).

Specialist insertions and direct-to-P3 cases are in section 5.

### 2.2 D1 stores

| Store (binding) | Writers to gate | Primary (P1) | Backup (P2) |
| --- | --- | --- | --- |
| `civicsignal` (`CIVIC_DB`, `PROCUREMENT_DB`) | Pipeline publication; home workspace procurement watches and briefs; API operator; `scripts/lib/d1-load.ts` statute loads | Pipeline operator | API operator |
| `civicsignal-api-auth` (`AUTH_DB`) | Key mint and revocation; key timestamps; workspace administration; auth migrations | API operator and identity administrator | Billing owner (usage identity) |
| `civicsignal-app-auth` (`APP_AUTH_DB`) | Home workspace and auth service | Workspace operator | API operator and identity administrator |
| `civicsignal-stage-committees-45-1` (`COMMITTEE_DB`) | House collector; daily jobs | House-collector operator | Daily-jobs operator |
| `civicsignal-stage-funding` (`FUNDING_DB`) | Funding collectors; daily checks | Funding-collector operator | Daily-checks operator |
| `civicsignal-stage-consultations` (`CONSULTATIONS_DB`) | Consultations collectors; institution coverage; daily checks | Consultations-collector operator | Institution-coverage operator |
| `civicsignal-stage-daily-checks-auth` (`AUTH_DB`) | Daily checks | Daily-checks operator | Pipeline operator |

### 2.3 R2, Vectorize, auth and snapshot

| Resource | Writers to gate | Primary (P1) | Backup (P2) |
| --- | --- | --- | --- |
| R2 `civicsignal-corpus` | Corpus writes from `services/snapshot` | Snapshot operator | Pipeline operator |
| R2 `civicsignal-stage-weekly` | Statutes export; pipeline publication; publications, gazette, hansard, parliament, committee-senate and written-questions collectors | Pipeline operator | Statutes-export operator |
| Vectorize corpus index | Pipeline publication vector upserts and deletes | Pipeline operator | Vectorize store administrator |
| Authorization store, API key authority and `API_KEY_USAGE` namespace | Authenticated HTTP and MCP timestamp writes; key administration; usage reservations and settlements | API operator and identity administrator | Billing owner |
| Snapshot Worker/Workflow and protected corpus copy | Scheduled and manual snapshot runs | Snapshot operator | Pipeline operator |

The MP-04 handoff owner roles map onto these operators: the pipeline owner owns the corpus D1, weekly R2 and Vectorize rows; the API operator and identity administrator owns the auth rows; the billing owner owns the usage identity; the release engineer and store administrators own the window and store-level operations. The collector, snapshot and export operators are delegated pipeline or store roles.

**Binding caveat:** the root config also binds `AUTH_DB` and `COMMITTEE_DB`, and the October inventory predates the 2026-11-28 production cutover. Reconfirm each production binding privately before the window; a mismatch is a stop condition.

### 2.4 Backups

Operator backups in this register are people (or agents), not data. The protected data copy is separate: the snapshot operator produces it, the release engineer verifies its canonical observation, and MP-05 owns restore. A capture is not accepted without a verified protected copy.

## 3. RACI

Legend: **A** accountable (exactly one per row), **R** responsible, **C** consulted, **I** informed.

| Activity | `ladmin` | EM | Primary | Backup | Billing | Identity |
| --- | --- | --- | --- | --- | --- | --- |
| Confirm named people and the monthly slot | **A/R** | C | I | I | I | I |
| Approve the D-03 capture budget | **A** | R | C | I | C | C |
| Publish the window and collect acknowledgements | I | **A/R** | R | C | C | C |
| Stop and drain each captured writer | I | **A** | R | R | C | C |
| Verify bindings, schema, highwaters and guard | I | **A** | R | C | I | C |
| Execute and seal the capture | I | **A** | R | C | I | I |
| Reconcile an ambiguous result | C | **A/R** | C | C | C | C |
| Authorize resume | I | **A/R** | R | C | C | C |
| Issue or rotate scoped credentials | I | **A** | C | I | I | R |
| Verify the protected copy and rollback target | I | **A** | R | C | I | I |
| Close out and review the window | **A** | R | C | C | C | C |

## 4. Common maintenance interval

**Decision (working, 2026-12-07):** one common window each month, in a fixed UTC slot, with a **4 h hard cap**, opened only after **one timed rehearsal** passes. The monthly cadence, the cap and the rehearsal gate are fixed. The slot below is proposed and is not in force until the accountable authority confirms it.

| Item | Rule |
| --- | --- |
| Cadence | Monthly; the same UTC day and start time every month |
| Proposed slot | First Saturday, 02:00-06:00 UTC. It sits outside the Saturday 12:00-17:30 UTC pipeline band and the daily 11:23 UTC production pipeline calendar, and off-peak for Canadian users. **Pending confirmation (section 7).** |
| Cap | 4 h from T0, the first stop acknowledgement. No extension. |
| Notice | 14 days for a window; 7 days for a reschedule; otherwise the window is cancelled |
| Rehearsal gate | One timed rehearsal with every primary and backup, measuring drain per writer, before the first live window |
| Abort margin | Capture complete by T0+3 h; resume authorized by T0+3 h 30; hard end T0+4 h |
| After a miss | The next monthly slot, not an ad-hoc window. An emergency exception is the accountable authority's decision. |
| Drain time | **UNKNOWN** until the rehearsal. The live window does not open if the rehearsal drain exceeds 3 h. |

### 4.1 Stop, drain, reconcile and resume

1. **Open.** The release engineer announces T0 and starts the clock at the first stop acknowledgement. Record the channel and the clock owner.
2. **Stop.** Each primary stops new admissions for its resource and records the acknowledgement time. The backup covers an unavailable primary.
3. **Drain.** In-flight work completes or is cancelled. For each writer record the last accepted change, the drain-complete time and an evidence pointer.
4. **Verify.** No active writer; no open publication guard; no active migration; bindings and schema match the private packet; sequence highwaters match; D1, snapshot and Vectorize state are coherent; the canonical protected copy is observed.
5. **Capture.** Run only the approved D-03 packet. Read source facts before and after the KV views and the continued export, download the exact signed SQL, and seal locally. Never replay an uncertain export start automatically.
6. **Reconcile.** The named reconciler resolves ambiguous rows, sequence values or settlements. Absent values stay distinct from explicit zero, and deleted highwaters are never reconstructed from surviving row IDs. An unresolved result goes to P4.
7. **Resume.** The release engineer authorizes resume explicitly, per resource, after reconciliation. Each primary records the restart and confirms that new work is accepted.
8. **Close.** Record actual drain, capture and resume times, append them to the measured table, and note every deviation.

Only the release engineer may keep maintenance active inside the cap. No one may extend past it.

## 5. Escalation path

Acknowledge within 15 minutes at each level, then escalate.

| Level | Role | Use when |
| --- | --- | --- |
| P1 | Primary operator | First page for any stop, drain, verification or restart failure |
| P2 | Backup operator | P1 misses the 15-minute target or is unavailable |
| P3 | Release engineer (EM) | P2 misses the target; any ambiguous result; any abort; cap or credential risk |
| P4 | Accountable authority (`ladmin`) | P3 misses the target; any exception to the slot, cap, budget or resume decision |

Specialist insertions:

- **Auth or key uncertainty:** the identity administrator joins before P3.
- **Usage holds, ambiguous settlements or billing:** the billing owner joins before P3.
- **Suspected credential exposure or destructive action:** page P3 and P4 immediately, in parallel.
- **Data uncertainty:** the release engineer owns reconciliation; if it stays unresolved, P4 authorizes resume.

No one below P3 may authorize resume after an ambiguous result. No one below P4 may change the slot, cap or budget.

## 6. Timed rehearsal checklist

One rehearsal must pass before the first live window. Run it against non-production resources or a sealed fixture with the same role set. Every primary and backup participates. Record UTC times and an evidence pointer beside each item.

### 6.1 Before

- [ ] Every primary and backup holder is named and confirmed (section 7).
- [ ] Each escalation level is paged once and answers.
- [ ] The rehearsal budget is approved under D-03.
- [ ] The resource list and bindings are frozen for the rehearsal.
- [ ] Credentials are scoped, expire after the rehearsal, and are stored outside the repository.
- [ ] The capture packet and abort conditions are reviewed.
- [ ] No migration or publication guard is active at the start.

### 6.2 During (timed)

- [ ] T0 is recorded and the clock owner is named.
- [ ] Each primary records a stop acknowledgement per resource.
- [ ] Each writer drains; drain time is recorded per resource.
- [ ] The backup takes over one simulated P1 failure and drains it.
- [ ] An escalation from P1 to P3 is exercised once.
- [ ] Sequence highwaters are recorded; absent and zero stay distinct.
- [ ] Snapshot and Vectorize coherence is checked and recorded.
- [ ] The capture read sequence runs, or is simulated exactly.
- [ ] One ambiguous result is injected and reconciled by the named reconciler.
- [ ] Resume is authorized explicitly and recorded per resource.
- [ ] Restart is verified: new work is accepted on every resource.

### 6.3 After

- [ ] Drain time for the longest writer and total rehearsal time are recorded.
- [ ] Cap check: drain is under 3 h, so a live capture fits the 4 h cap.
- [ ] Every gap or surprise has an owner.
- [ ] This register records the measured drain.
- [ ] The release engineer signs the rehearsal receipt; `ladmin` accepts it before the first live window.

| Measure | Rehearsal | First live window |
| --- | --- | --- |
| Longest writer drain | UNKNOWN | UNKNOWN |
| Total stop-to-resume | UNKNOWN | UNKNOWN |

## 7. Names and decisions requiring the user's confirmation

Only `ladmin` is confirmed. No other person is named in this register. A role title is not a person, and no holder may be inferred from a service name or an email alias.

| Role | Scope | Primary holder | Backup holder |
| --- | --- | --- | --- |
| Pipeline operator | Corpus D1, weekly R2, Vectorize; snapshot backup | **UNCONFIRMED** | **UNCONFIRMED** |
| API operator and identity administrator | API auth D1, app-auth backup, authorization and keys | **UNCONFIRMED** | **UNCONFIRMED** |
| Billing owner | Usage identity; API auth backup | **UNCONFIRMED** | **UNCONFIRMED** |
| Workspace operator | App auth D1 | **UNCONFIRMED** | **UNCONFIRMED** |
| House-collector operator | Committees D1 | **UNCONFIRMED** | **UNCONFIRMED** |
| Daily-jobs operator | Committees backup, funding backup, daily-checks auth | **UNCONFIRMED** | **UNCONFIRMED** |
| Funding-collector operator | Funding D1 | **UNCONFIRMED** | **UNCONFIRMED** |
| Consultations-collector operator | Consultations D1 | **UNCONFIRMED** | **UNCONFIRMED** |
| Institution-coverage operator | Consultations backup | **UNCONFIRMED** | **UNCONFIRMED** |
| Snapshot operator | R2 corpus, snapshot workflow | **UNCONFIRMED** | **UNCONFIRMED** |
| Statutes-export operator | Weekly R2 backup | **UNCONFIRMED** | **UNCONFIRMED** |
| Vectorize store administrator | Vectorize backup | **UNCONFIRMED** | **UNCONFIRMED** |
| Reconciler | Ambiguous capture result | **UNCONFIRMED** | **UNCONFIRMED** |
| Credential issuer | Scoped tokens for the window | **UNCONFIRMED** | **UNCONFIRMED** |

| Decision | State |
| --- | --- |
| Monthly slot (proposed: first Saturday, 02:00-06:00 UTC) | **UNCONFIRMED** - user |
| D-03 capture budget | **OPEN** - separate approval |
| Whether the capture includes the original authorization KV store | **UNCONFIRMED** - identify remaining writers first |
| Release engineer | **APPROVED** - EM agent, no person named |

## 8. Preconditions and stop conditions

Before a window opens:

- Production bindings, schemas and sequence highwaters are reconfirmed privately; no secret enters this register.
- Every owner has a primary and a backup, and a reconciler is appointed.
- A D-03 budget for the capture packet is approved.
- The canonical protected copy is observed and independently verified.
- No publication guard is open and no migration is active at window start.

Abort and preserve the private evidence on:

- Any active writer, binding or schema drift, open publication guard, unsealed read or budget overrun.
- A credential that expires before cleanup.
- Reaching T0+3 h with the capture incomplete, or T0+4 h with writers not resumed.

Never replay an uncertain export start automatically. Resume only after the named authority reconciles.

## 9. Decision record

**Chosen: Option A - monthly fixed UTC window, 4 h cap, after one timed rehearsal.** It bounds staleness while keeping four owners' stop and drain cost to one freeze a month.

- **Risk:** the 4 h cap may be too short, and monthly leaves up to a month of staleness. The rehearsal measures drain; if drain exceeds 3 h the live window does not open and the interval is re-decided.
- **Not chosen now:** weekly 2 h (four times the coordination), event-driven (schema and writer drift), quarterly (stalest evidence, weakest MP-05 rollback proof).

## 10. Sources

- `wrangler.jsonc`; `services/*/wrangler.jsonc` (D1 bindings above)
- `docs/V1-RELEASE.md` MP-04 production capture handoff (owner table, interval)
- `docs/PLAN.md` line 1571 (D-04 register) and the MP-04 qualification section
- `docs/RECONCILED-PLAN.md` sections 6.2, 10 and 11
- `docs/PROTECTED-PRODUCTION-ACQUISITION-REVIEW.md` (capture and maintenance gaps)
- `scripts/lib/d1-load.ts` (statutes D1 writer)
