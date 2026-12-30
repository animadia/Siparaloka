import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const ORIGIN = "https://animasipar.augies270.workers.dev";
function makeRequest(path, options = {}) {
  return new Request("https://siparaloka.test" + path, {
    method: options.method || "GET",
    headers: {
      Origin: ORIGIN,
      ...(options.token ? { Authorization: "Bearer " + options.token } : {}),
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {})
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {})
  });
}
const env = { CORS_ORIGINS: ORIGIN };

function fakeDb(firstRow = null) {
  return {
    statements: [],
    prepare(sql) {
      const state = { sql, values: [] };
      return {
        bind(...values) {
          state.values = values;
          return {
            first: async () => firstRow,
            all: async () => ({ results: [] }),
            run: async () => ({ success: true })
          };
        }
      };
    },
    async batch(statements) {
      this.statements.push(...statements);
      return statements.map(() => ({ success: true }));
    }
  };
}

test("public Knowledge Base endpoint is safely unavailable without D1", async () => {
  const response = await worker.fetch(makeRequest("/api/v1/knowledge"), env);
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.code, "knowledge_database_not_configured");
});

test("Knowledge Base admin refuses requests when the admin secret is absent", async () => {
  const response = await worker.fetch(makeRequest("/api/v1/admin/knowledge/documents"), env);
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.code, "admin_not_configured");
});

test("Knowledge Base admin rejects an invalid bearer token", async () => {
  const response = await worker.fetch(
    makeRequest("/api/v1/admin/knowledge/documents", { token: "wrong-token" }),
    { ...env, KB_ADMIN_TOKEN: "correct-token", KB_DB: fakeDb() }
  );
  assert.equal(response.status, 401);
});

test("public Knowledge Base list returns only the published collection", async () => {
  const response = await worker.fetch(
    makeRequest("/api/v1/knowledge?domain=history&limit=5"),
    { ...env, KB_DB: fakeDb() }
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.deepEqual(body.results, []);
});

test("manual import stores new documents as drafts requiring review", async () => {
  const db = fakeDb();
  const payload = {
    sources: [{
      source_id: "KBS-000101",
      canonical_url: "https://example.org/history",
      title: "Sumber contoh untuk pengujian API",
      publisher: "Penerbit Contoh",
      source_type: "official_primary",
      publisher_domain: "example.org",
      language: "id",
      access_status: "public",
      rights_status: "metadata_only",
      allowed_usage: ["metadata", "internal_review"]
    }],
    topics: [{
      topic_id: "KBT-000101",
      slug: "history-api-test",
      label: "History API Test",
      description: "Topik khusus untuk pengujian endpoint.",
      domain: "history"
    }],
    documents: [{
      document_id: "KBD-000101",
      title: "Dokumen pengujian Knowledge Base",
      document_type: "historical_article",
      primary_domain: "history",
      language: "id",
      topics: ["history-api-test"],
      summary: "Ringkasan dokumen dummy.",
      canonical_source_id: "KBS-000101",
      source_ids: ["KBS-000101"],
      related_entities: [],
      content_rights: "metadata_and_summary_only"
    }],
    claims: [],
    quotes: [],
    metrics: []
  };
  const response = await worker.fetch(
    makeRequest("/api/v1/admin/knowledge/import", { method: "POST", token: "test-admin", body: payload }),
    { ...env, KB_ADMIN_TOKEN: "test-admin", KB_DB: db }
  );
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.counts.documents, 1);
  assert.equal(body.publication_status, "draft");
  assert.equal(body.verification_status, "needs_review");
  assert.ok(db.statements.length > 0);
});

test("admin can edit a draft document and the version is audited", async () => {
  const db = fakeDb({
    document_id: "KBD-000201",
    is_example: 0,
    publication_status: "draft",
    verification_status: "needs_review",
    version: 1
  });
  const response = await worker.fetch(
    makeRequest("/api/v1/admin/knowledge/documents/KBD-000201", {
      method: "PATCH",
      token: "test-admin",
      body: { title: "Judul diperbaiki", summary: "Ringkasan hasil koreksi." }
    }),
    { ...env, KB_ADMIN_TOKEN: "test-admin", KB_DB: db }
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.version, 2);
  assert.ok(body.updated_fields.includes("title"));
  assert.ok(db.statements.length === 2);
});

test("admin cannot edit a published document through the draft editor", async () => {
  const db = fakeDb({
    document_id: "KBD-000202",
    is_example: 0,
    publication_status: "published",
    verification_status: "verified",
    version: 2
  });
  const response = await worker.fetch(
    makeRequest("/api/v1/admin/knowledge/documents/KBD-000202", {
      method: "PATCH",
      token: "test-admin",
      body: { title: "Tidak boleh diubah langsung" }
    }),
    { ...env, KB_ADMIN_TOKEN: "test-admin", KB_DB: db }
  );
  assert.equal(response.status, 409);
  assert.equal(db.statements.length, 0);
});

test("CORS preflight allows authenticated PATCH calls from AnimaSipar", async () => {
  const response = await worker.fetch(new Request("https://siparaloka.test/api/v1/admin/knowledge/documents/KBD-000201", {
    method: "OPTIONS",
    headers: {
      Origin: ORIGIN,
      "Access-Control-Request-Method": "PATCH",
      "Access-Control-Request-Headers": "authorization,content-type"
    }
  }), env);
  assert.equal(response.status, 204);
  assert.match(response.headers.get("Access-Control-Allow-Methods") || "", /PATCH/);
  assert.match(response.headers.get("Access-Control-Allow-Headers") || "", /Authorization/);
});
