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

## Siparaloka AI runtime

The repository now includes a Cloudflare Worker in `src/index.js`. It is the AI backend; the AnimaSipar website is intended to host only the chat interface.

- `POST /api/ask` accepts a JSON body such as `{"message":"Ceritakan karya animasi ..."}`.
- `GET /health` reports whether the Worker is reachable.
- The Worker retrieves public catalogue records from AnimaSipar's read-only API, then sends only verified records to Workers AI.
- Film records come from AnimaSipar's already-published and verified film catalogue. Organization and event results are additionally filtered to `verification_status: "verified"`.
- Responses include archive record IDs, archive API links, and available official/source links. The model is instructed not to fill missing facts from general knowledge.
- The browser chat should call this Worker from the AnimaSipar origin. Only the configured CORS origin is allowed.

The `metadata/index.json` pipeline remains a separate Siparaloka curation/import path. It currently contains zero production records and is not presented as a complete representation of the AnimaSipar archive.

## Deploy the AI Worker

1. Install Node.js 22 or newer and run `npm install`.
2. Connect Wrangler to the Cloudflare account that will host Siparaloka.
3. Confirm the Workers AI binding is available, then run `npm test`.
4. Deploy with `npm run deploy`.
5. Copy the deployed Worker URL and configure the AnimaSipar chat widget to use that URL.

Workers AI inference can incur usage charges. Do not put API tokens or secrets in browser code or commit them to this repository.

## Deploy to Cloudflare

The AI runtime is deployed separately from the AnimaSipar website.

1. Make sure a Worker named `siparaloka-ai` exists in the same Cloudflare account as AnimaSipar and that the account's `workers.dev` subdomain is enabled. A first-time creation may require Workers Admin; to use a narrower token, create the Worker name in the Cloudflare dashboard first, then grant the token Workers Editor scoped to that Worker.
2. In **Siparaloka → Settings → Secrets and variables → Actions**, add `CLOUDFLARE_API_TOKEN`. The token must be allowed to deploy the existing Worker. Do not add the token to source code or send it through chat.
3. Open **Actions → Deploy Siparaloka AI Worker → Run workflow**.
4. Select `main`, check `confirm_production_deploy`, and run the workflow.
5. The workflow runs `npm test`, deploys the Worker, then checks `https://siparaloka-ai.augies270.workers.dev/health`.
6. When deployment succeeds, visit AnimaSipar's `/ai.html` page and send a test question.

Do not paste a Cloudflare API token into source code, issues, pull requests, or chat. The deploy workflow is manual and requires the explicit confirmation input.

## Important limitations

- Passing JSON validation does not prove that historical claims are true. Human source review is required.
- The first runtime uses keyword retrieval from AnimaSipar's public read API, not semantic/vector search.
- The runtime can only answer with records currently available through the public AnimaSipar API. Google Drive source sheets are not yet synchronized automatically.
- A verified record status is a curation signal; the model still must not infer details that the record does not contain.
- Do not upload raw animation videos, renders, Blender projects, or other large production files. Keep metadata and source links only.

## Record ID convention

Use permanent, unique IDs such as `IAA-0001`, `IAA-0002`, and so on. Never recycle an ID after deleting or correcting a record.
