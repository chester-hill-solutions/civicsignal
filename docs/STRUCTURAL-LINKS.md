# Structural links — file-scoped record links

Status: implemented in the workspace file surface; preview migration only.
No production deploy.

## What it is

A structural link is an explicit, analyst-chosen connection from a policy file
to a real record:

- a bill
- a committee study
- a committee report
- a government response

The link is not inferred from a question, a watch term, a body mention or a
model score. The analyst selects the record, and the server resolves it through
`/api/workspace/record` before writing anything. A form cannot attach a record
that does not exist.

## Storage

Migration: `services/home/auth-migrations/0011_policy_file_structural_link.sql`

Table `policy_file_structural_link` stores:

- `workspace_id`, `file_id`
- `source`, `target_type`, `record_key`, `kind`, `title`
- `official_url`, `language`, `record_date`
- `created_by`, `created_at`

The resolved snapshot is stored with the link so the citation survives a
source outage. The primary key prevents duplicate links to the same target.

## API

- `GET /api/workspace/record?recordKey=committee:<id>:<en|fr>` resolves one
  committee study, report or government response from the same committee
  preview database as the feed.
- `GET /api/workspace/feed` injects linked records with
  `matchReasons: ['structural-link']`; the UI classifies them as **Likely
  related** because they are direct links, not because semantic similarity
  promoted them.

## File UI

- A **Linked records** section on the policy file page lists the attached
  records with type, date, official source and author.
- **Link a record** searches the covered committee sources by title or term,
  then attaches a chosen result.
- **Unlink** removes the link and does not delete the source record.
- Bills are shown as not yet connected; the UI does not offer a link that
  cannot be resolved.

## Gates

- Read: existing `workspace.policy_view` / file membership.
- Attach and detach: existing `workspace.file_feed` plus the file's write
  permission. No new paid feature or feature key.

## Tests

- `test/policy-file-links.test.ts` — attach, list, refresh, detach, viewer and
  cross-tenant refusal, invalid HTTPS source.
- `test/workspace-record.test.ts` — resolver refuses non-structural kinds and
  unknown keys.
- `test/policy-file-feed.test.ts` — a structural link is classified as likely.
