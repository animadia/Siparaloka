# Siparaloka Research Archive

This directory is the **canonical GitHub archive for research collected for Siparaloka**. Research records are committed here first; conversational summaries are not the system of record.

## Formats

- `batches/<date>-<name>/sources.jsonl`: one source record per line, aligned with `knowledge/schemas/source.schema.json`.
- `batches/<date>-<name>/documents.jsonl`: curator-authored synthesis records aligned with `knowledge/schemas/document.schema.json`.
- `batches/<date>-<name>/claims.jsonl`: atomic claims aligned with `knowledge/schemas/claim.schema.json`.
- `batches/<date>-<name>/quotes.jsonl`: short attributed quotations aligned with `knowledge/schemas/quote.schema.json`; include speaker, source, context and timestamp/date where available.
- `batches/<date>-<name>/social-observations.jsonl`: paraphrased public-post/comment observations aligned with `schemas/social-observation.schema.json`.
- `batches/<date>-<name>/collection-notes.md`: human-readable findings, limitations and next steps.
- `manifest.json`: archive conventions and collection status.

JSONL means one complete JSON object per line. Do not wrap a JSONL file in an array.

## Collection rules

1. Keep the original canonical URL and source identifier for every record.
2. Separate publication date, event date and capture date. Never infer a precise date from a relative label.
3. Distinguish fact, metric, opinion, interpretation, personal experience and disputed claim.
4. A social post or comment is evidence that a person expressed a view; it is not proof that the view is factually correct or representative.
5. Keep engagement figures as timestamped snapshots, not permanent popularity scores.
6. Do not store private messages, closed-group content, login-gated material, or content obtained by bypassing access controls.
7. Prefer metadata, concise summaries and original curator-authored synthesis. Do not copy full articles, transcripts, comments or protected creative works into this public-facing research export without permission.
8. Minimize personal data. Do not export commenter handles or full comment text unless attribution is essential and the use is appropriate.
9. Preserve contradictory evidence. Do not silently overwrite earlier research; create a new batch or version.
10. Everything begins as draft/unverified. Promotion into the Knowledge Base requires the existing human review and publication process.

## Batch process

1. Discover candidate sources across primary, academic, editorial and public-community channels.
2. Open sources and inspect the actual content; search snippets are discovery hints, not final evidence.
3. Record source metadata in `sources.jsonl`.
4. Write an original synthesis in `documents.jsonl`; attach evidence to each material claim.
5. Store public discussion samples in `social-observations.jsonl` as paraphrases, with platform, URL, date, capture timestamp, topic and caveats.
6. Validate JSON and schema compliance before commit.
7. Review the Git diff and commit the batch to `main`.
8. Only after review, import eligible records into the D1 Knowledge Center. GitHub remains the research archive and version history.

## Current batch

See [Initial Research Scan — 31 December 2026](batches/2026-12-31-initial-scan/collection-notes.md).

## Important distinction

GitHub is the archive and version-control layer. The active D1 Knowledge Base is a separate runtime store used by Siparaloka. A commit to GitHub does **not** automatically publish records to the live AI retrieval API.
