import test from "node:test";
import assert from "node:assert/strict";
import worker, { extractSearchTerms, retrieveArchiveContext } from "../src/index.js";

const ORIGIN = "https://animasipar.augies270.workers.dev";
const API = "https://animasipar-api.augies270.workers.dev";

function makeEnv(ai = { run: async () => ({ response: "Jawaban berbasis arsip." }) }) {
  return {
    AI: ai,
    AI_MODEL: "@cf/google/gemma-4-26b-a4b-it",
    ANIMASIPAR_API: API,
    CORS_ORIGINS: ORIGIN
  };
}

function request(path, { method = "GET", body, origin = ORIGIN } = {}) {
  return new Request(`https://siparaloka.test${path}`, {
    method,
    headers: {
      ...(origin ? { Origin: origin } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {})
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
}

function filmFixture() {
  return {
    film_id: "film-adit",
    title: "Adit Sopo Jarwo",
    release_year: 2014,
    production_category: "serial",
    synopsis: "Serial animasi tentang persahabatan.",
    legacy_creator_text: "Contoh kredit yang tercatat",
    legacy_studio_text: "MD Animation",
    verification_status: "verified",
    official_watch_url: "https://example.org/watch"
  };
}

function ipFixture() {
  return {
    ip_id: "ip-marbel", ip_name: "Marbel", ip_slug: "marbel",
    ip_stage: "published", ip_type: "game", ip_category: "interactive",
    first_release_year: 2010, creator_name: "Educa Studio",
    owner_organization_name: "Educa Studio", status: "active",
    description: "IP edukasi dan permainan anak.",
    verification_status: "verified", publication_status: "published",
    source_url: "https://example.org/marbel", source_title: "Situs resmi"
  };
}

async function mockArchiveFetch(url) {
  const parsed = new URL(url);
  if (parsed.pathname === "/api/v1/films") {
    const q = parsed.searchParams.get("q") || "";
    const year = parsed.searchParams.get("year_from");
    const match = filmFixture();
    if (!q || match.title.toLowerCase().includes(q) || (year && Number(year) === 2014)) {
      return Response.json({ ok: true, total: 1, results: [match] });
    }
    return Response.json({ ok: true, total: 0, results: [] });
  }
  if (parsed.pathname === "/api/v1/organizations") {
    const q = (parsed.searchParams.get("q") || "").toLowerCase();
    const verified = {
      organization_id: "org-mazi",
      organization_name: "Mazi Production",
      organization_group: "studio",
      organization_type: "studio animasi",
      verification_status: "verified",
      official_website: "https://example.org"
    };
    const unverified = {
      organization_id: "org-unverified",
      organization_name: "Mazi Production Fan Page",
      organization_group: "studio",
      verification_status: "unverified"
    };
    const results = [verified, unverified].filter((item) => item.organization_name.toLowerCase().includes(q));
    return Response.json({ ok: true, count: results.length, results });
  }
  if (parsed.pathname === "/api/v1/ips") {
    const q = (parsed.searchParams.get("q") || "").toLowerCase();
    const row = ipFixture();
    const results = !q || [row.ip_name,row.ip_slug,row.creator_name,row.owner_organization_name].some((v) => String(v || "").toLowerCase().includes(q)) ? [row] : [];
    return Response.json({ ok: true, count: results.length, results, complete: true });
  }
  if (parsed.pathname === "/api/v1/events") {
    return Response.json({
      ok: true,
      results: [{
        event_id: "event-1",
        event_name: "Festival Animasi Uji",
        event_type: "festival",
        verification_status: "verified",
        official_url: "https://example.org/festival"
      }]
    });
  }
  return Response.json({ ok: false }, { status: 404 });
}

test("extractSearchTerms removes question words and keeps names", () => {
  assert.deepEqual(extractSearchTerms("Siapa sutradara Adit Sopo Jarwo?"), {
    terms: ["adit", "sopo", "jarwo"],
    year: null
  });
});

test("retrieveArchiveContext only returns verified organization and event records", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockArchiveFetch;
  try {
    const context = await retrieveArchiveContext("studio Mazi Production", makeEnv());
    assert.ok(context.records.some((record) => record.id === "org-mazi"));
    assert.ok(!context.records.some((record) => record.id === "org-unverified"));
    assert.ok(context.records.every((record) => record.verification_status === "verified"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("broad overview query loads multiple verified archive categories", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockArchiveFetch;
  try {
    const context = await retrieveArchiveContext("Ceritakan gambaran perjalanan animasi Indonesia", makeEnv());
    assert.ok(context.records.some((record) => record.kind === "film"));
    assert.ok(context.records.some((record) => record.kind === "organization"));
    assert.ok(context.records.some((record) => record.kind === "event"));
    assert.ok(context.records.some((record) => record.kind === "ip"));
    assert.ok(context.records.every((record) => record.verification_status === "verified"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("retrieveArchiveContext includes verified published IP records", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockArchiveFetch;
  try {
    const context = await retrieveArchiveContext("Apa yang tercatat tentang IP Marbel?", makeEnv());
    const record = context.records.find((item) => item.kind === "ip");
    assert.ok(record);
    assert.equal(record.id, "ip-marbel");
    assert.ok(record.archive_url.includes("api/v1/ips/marbel"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("health endpoint reports the service without requiring AI calls", async () => {
  const response = await worker.fetch(request("/health"), makeEnv());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.service, "siparaloka-ai");
  assert.equal(body.archive_source, "AnimaSipar public API");
});

test("chat endpoint returns grounded answer and server-generated citations", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockArchiveFetch;
  let aiCalled = false;
  const env = makeEnv({
    run: async (_model, input) => {
      aiCalled = true;
      assert.match(input.messages[0].content, /HANYA berdasarkan record/);
      assert.match(input.messages[1].content, /Adit Sopo Jarwo/);
      return { response: "Adit Sopo Jarwo tercatat sebagai serial animasi tahun 2014." };
    }
  });
  try {
    const response = await worker.fetch(
      request("/api/ask", { method: "POST", body: { message: "Siapa sutradara Adit Sopo Jarwo?" } }),
      env
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.sources[0].id, "film-adit");
    assert.match(body.sources[0].archive_url, /api\/v1\/films\/film-adit/);
    assert.equal(aiCalled, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("follow-up question reuses the previous user query for archive retrieval", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockArchiveFetch;
  let promptText = "";
  try {
    const response = await worker.fetch(
      request("/api/ask", {
        method: "POST",
        body: {
          message: "Siapa sutradaranya?",
          history: [{ role: "user", content: "Apa yang tercatat tentang Adit Sopo Jarwo?" }]
        }
      }),
      makeEnv({
        run: async (_model, input) => {
          promptText = input.messages[1].content;
          return { response: "Tidak ada kredit sutradara yang tercatat pada data yang diberikan." };
        }
      })
    );
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.sources[0].id, "film-adit");
    assert.match(promptText, /Adit Sopo Jarwo/);
    assert.equal(body.meta.followup_context_used, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("unknown archive query returns the required no-data answer without calling AI", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/films")) return Response.json({ ok: true, results: [] });
    if (parsed.pathname.endsWith("/organizations")) return Response.json({ ok: true, results: [] });
    return Response.json({ ok: true, results: [] });
  };
  let aiCalled = false;
  try {
    const response = await worker.fetch(
      request("/api/ask", { method: "POST", body: { message: "Siapa kreator animasi fiktifxyz?" } }),
      makeEnv({ run: async () => { aiCalled = true; return { response: "Tidak ada." }; } })
    );
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.answer, "Tidak ada di arsip.");
    assert.equal(body.sources.length, 0);
    assert.equal(aiCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("chat endpoint rejects an unapproved origin", async () => {
  const response = await worker.fetch(
    request("/api/ask", { method: "POST", origin: "https://evil.example", body: { message: "Halo" } }),
    makeEnv()
  );
  assert.equal(response.status, 403);
});
