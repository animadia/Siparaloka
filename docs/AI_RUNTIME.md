# Siparaloka AI runtime

## Responsibility split

- **AnimaSipar** owns the animation archive data and the visible website/chat widget.
- **Siparaloka** owns question handling, archive retrieval, AI inference, response policy, and citation assembly.
- The Siparaloka Worker uses AnimaSipar's public read API. It does not write to AnimaSipar's D1 database.

## Request flow

1. The AnimaSipar chat widget sends `POST /api/ask` to the deployed Siparaloka Worker.
2. Siparaloka extracts search terms and retrieves matching films, organizations, and (when relevant) events.
3. The public film API already returns published + verified films. Siparaloka additionally requires `verification_status === "verified"` for every record type.
4. Only the filtered context is sent to Workers AI.
5. Siparaloka returns the answer and server-generated record links.

## API contract

Request:

```json
{
  "message": "Apa yang tercatat tentang Adit Sopo Jarwo?"
}
```

Response:

```json
{
  "ok": true,
  "answer": "Jawaban berbasis record arsip.",
  "sources": [
    {
      "kind": "film",
      "id": "archive-record-id",
      "title": "Judul yang tercatat",
      "archive_url": "https://animasipar-api.augies270.workers.dev/api/v1/films/archive-record-id",
      "source_links": []
    }
  ],
  "meta": {
    "records_used": 1,
    "query_terms": ["adit", "sopo", "jarwo"],
    "source_warnings": []
  }
}
```

If no verified record supports the question, the API returns the exact answer `Tidak ada di arsip.` and an empty source list.

## Configuration

See `wrangler.jsonc` for non-secret configuration:

- `AI_MODEL`: Workers AI model ID.
- `ANIMASIPAR_API`: public read API base URL.
- `CORS_ORIGINS`: comma-separated browser origins allowed to call the Worker.

The AI binding is named `AI`. Workers AI runs remotely, including during local development, and may incur charges.

## Current boundaries

- Retrieval uses API keyword search and the currently published AnimaSipar endpoints; it is not semantic/vector retrieval.
- The API's public film catalogue is verified and published. Organization and event data are post-filtered by the Worker.
- Google Drive spreadsheets and other external datasets are not yet synchronized into the runtime.
- The repo's own `metadata/index.json` currently has zero production records; it remains a separate curation/import channel.
- Search endpoints return a bounded number of matches. Large comparative research tasks may need a later pagination/ingestion layer.
- Rate limiting uses per-isolate memory as a basic abuse guard. It is not a durable global quota system.

## Local checks and deploy

```bash
npm install
npm test
npm run dev
npm run deploy
```

After deployment, check `/health`, then configure the AnimaSipar widget with the deployed Worker URL. Do not expose Cloudflare account credentials in the browser.
