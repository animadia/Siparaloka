# Siparaloka — Indonesian Animation Archive

An evidence-first metadata archive for Indonesian animation works, studios, independent creators, campus and vocational-school teams, production credits, and source links.

## Repository structure

- `metadata/entries/` — one JSON file per real archive record.
- `metadata/index.json` — generated lightweight search index; verified production records only.
- `schema/` — JSON Schema used by automated validation.
- `examples/entries/` — clearly marked dummy records for testing; never indexed.
- `curation/` — human verification policy and curator notes.
- `scripts/` — index-building scripts.
- `.github/workflows/` — GitHub Actions validation and index generation.
- `system_prompt.md` — strict evidence-only assistant instructions.

## Add a real archive entry

1. Create a file in `metadata/entries/` named with its permanent ID, for example `IAA-0001.json`.
2. Follow `schema/entry.schema.json`.
3. Add source URLs that support the record. Each listed crew member must have a source URL supporting that person's credit.
4. Keep `verification_status` as `unverified` until a human curator checks the evidence.
5. Only set `verification_status` to `verified` after review. Add `verified_on` and `verified_by`.
6. Commit or open a Pull Request. GitHub Actions validates every JSON record.

## Index policy

Only records in `metadata/entries/` with `verification_status: "verified"` and `is_example: false` enter `metadata/index.json`.

Unverified and needs-review records remain in the source archive but are excluded from the AI index. Files under `examples/entries/` are always excluded.

## Run the workflow

Open **Actions → Validate Animation Archive**. It runs automatically on pushes and Pull Requests to `main`; you can also use **Run workflow** on `main`.

On a push to `main`, a separate write-enabled job rebuilds and commits `metadata/index.json`. Pull Request validation runs with read-only repository permissions.

## Important limitations

- Passing JSON validation does not prove that historical claims are true. Human source review is required.
- The first version uses lightweight text indexing, not a vector database.
- The AI must be supplied with the latest `metadata/index.json`; this repository does not automatically connect to a chat model.
- Do not upload raw animation videos, renders, Blender projects, or other large production files. Keep metadata and source links only.

## Record ID convention

Use permanent, unique IDs such as `IAA-0001`, `IAA-0002`, and so on. Never recycle an ID after deleting or correcting a record.
