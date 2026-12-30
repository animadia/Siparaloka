# Verification and Curation Policy

## 1. Verified

A record may be marked \`verified\` only after a human curator checks the relevant evidence.

At minimum:
- The title is supported by a reliable source.
- The release year is supported, or remains null if it cannot be established.
- The animation format is supported.
- The origin or production organization is supported, or explicitly marked unknown.
- Each listed crew member and role has a supporting source URL in that credit object.
- The primary \`source_url\` identifies a source relevant to the work.
- The curator records \`verified_on\` and \`verified_by\`.

A source link being present does not by itself make a record verified.

## 2. Unverified

Use \`unverified\` when a record has been collected but its claims have not yet been checked sufficiently.

## 3. Needs review

Use \`needs_review\` when sources conflict, credits are disputed, a source is incomplete, or a curator needs another review.

## 4. Source hierarchy

Prefer:
1. Official studio or production website.
2. Official creator or animator portfolio.
3. Official film, festival, broadcaster, or distributor catalogue.
4. On-screen credits or official production documents.
5. Reputable publications and interviews.

A secondary source may support research, but record its nature in \`notes\`.

## 5. Claim-level evidence

Do not assume one URL supports every field. Use \`additional_source_urls\` for additional sources and the per-credit \`source_url\` for crew claims.

When a source does not support a field, leave the field unknown or null rather than infer it.

## 6. Media policy

Do not commit raw animation videos, renders, source project files, Blender files, or large production assets. Store archive metadata and links to original sources only.

## 7. Human responsibility

GitHub Actions validates structure, required fields, URL formatting, and unique IDs. It does not establish historical truth, source authenticity, or whether a URL actually supports a claim.

Only a human curator can approve a record as verified.


## 8. Knowledge Base Phase 0

The rules below apply to the research-oriented Knowledge Base and complement (rather than replace) the archive-entry rules above.

- Keep document verification and publication status separate. A document is eligible for public retrieval only when it is not an example, has `verification_status=verified`, and has `publication_status=published`.
- Verify claims individually. A verified document does not automatically verify every claim extracted from it; each factual claim must retain one or more source evidence references and a useful locator where available.
- Opinions, interpretations, forecasts, metrics, and disputed claims must retain their claim type and attribution. Never flatten them into unqualified facts.
- Quote records must identify the speaker, source, context, original language, and rights status. Keep quotations short and never fabricate or silently rewrite verbatim text.
- Metric records must include platform, unit, measurement timestamp, source, and methodology. Do not compare unlike platforms or metrics as though they were one scale.
- Keep publication date, event date, collection time, and last-check time distinct.
- Seed/example records must use `is_example=true`; examples are never eligible for publication or retrieval, even if a future editor changes their other fields.
- Schema validation checks structure and references only. It does not prove that the source is authentic or that the evidence actually supports the claim; human review remains mandatory.
