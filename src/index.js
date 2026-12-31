import { handleKnowledgeRequest } from "./knowledge.js";
import { SYSTEM_PROMPT } from "./prompt.js";

const DEFAULT_API = "https://animasipar-api.augies270.workers.dev";
const DEFAULT_MODEL = "@cf/google/gemma-4-26b-a4b-it";
const MAX_MESSAGE_LENGTH = 800;
const MAX_SEARCH_TERMS = 4;
const MAX_CONTEXT_RECORDS = 12;
const REQUEST_WINDOW_MS = 60_000;
const REQUEST_LIMIT = 12;
const rateBuckets = new Map();

const STOP_WORDS = new Set([
  "apa","apakah","siapa","siapakah","kapan","dimana","di","ke","dari","pada",
  "yang","dan","atau","untuk","tentang","dengan","oleh","ini","itu","saya",
  "aku","kami","kita","tolong","coba","carikan","cari","jelaskan","ceritakan",
  "sebutkan","tampilkan","daftar","ada","saja","sajakah","berapa","bagaimana",
  "mengapa","kenapa","bisa","boleh","dong","ya","kah","tersebut","arsip",
  "indonesia","animasi","film","karya","video","studio","animator","animatornya",
  "sutradara","director","pembuat","pembuatnya","produser","produksi",
  "komunitas","kampus","sekolah","festival","acara","event","organisasi",
  "yangmana","dalam","tahun","semua","all","archive","arsipnya","sejarah","perjalanan","perkembangan","gambaran","ringkasan","overview","history","journey","evolusi","tercatat","terus","sutradaranya","kreatornya","animatornya","produsernya","karyanya","filmnya","studio-nya","tersebut","lanjut","selanjutnya"
]);

function normalise(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("id-ID");
}

export function extractSearchTerms(message) {
  const withoutUrls = String(message).replace(/https?:\/\/\S+/gi, " ");
  const words = normalise(withoutUrls)
    .match(/[\p{L}\p{N}][\p{L}\p{N}-]{1,49}/gu) || [];
  const year = words.find((word) => /^19\d{2}$|^20\d{2}$|^2100$/.test(word)) || null;
  const terms = [];
  for (const word of words) {
    if (STOP_WORDS.has(word) || /^19\d{2}$|^20\d{2}$|^2100$/.test(word)) continue;
    if (!terms.includes(word)) terms.push(word);
    if (terms.length >= MAX_SEARCH_TERMS) break;
  }
  return { terms, year };
}

function originAllowed(origin, env) {
  if (!origin) return true;
  const configured = String(env.CORS_ORIGINS || "https://animasipar.augies270.workers.dev")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return configured.includes(origin);
}

function responseHeaders(origin, env) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Vary": "Origin"
  });
  if (origin && originAllowed(origin, env)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
    headers.set("Access-Control-Max-Age", "86400");
  }
  return headers;
}

function json(data, status, origin, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: responseHeaders(origin, env)
  });
}

function isHttpsUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function addSourceLink(links, label, value) {
  if (!isHttpsUrl(value)) return;
  const url = String(value).slice(0, 2048);
  if (!links.some((item) => item.url === url)) links.push({ label, url });
}

function recordText(record, kind) {
  if (kind === "film") {
    return normalise([
      record.title, record.release_year, record.year_or_period_note,
      record.production_category, record.festival_or_path,
      record.legacy_creator_text, record.legacy_studio_text, record.synopsis
    ].filter(Boolean).join(" "));
  }
  if (kind === "ip") {
    return normalise([
      record.ip_name, record.ip_name_alt, record.ip_slug,
      record.ip_stage, record.ip_type, record.ip_category,
      record.first_release_year, record.creator_name,
      record.owner_organization_name, record.status, record.description
    ].filter(Boolean).join(" "));
  }
  if (kind === "organization") {
    return normalise([
      record.organization_name, record.organization_group,
      record.organization_type, record.foundation_year, record.city_or_base,
      record.address, record.official_website, record.archive_social_account,
      ...(record.social_links || []).map((link) => link.url)
    ].filter(Boolean).join(" "));
  }
  return normalise([
    record.event_name, record.event_type, record.start_date, record.end_date,
    record.status, record.venue_or_address, record.city_or_region,
    record.organizer_name_legacy, record.official_url
  ].filter(Boolean).join(" "));
}

function scoreRecord(record, kind, terms) {
  if (!terms.length) return 1;
  const text = recordText(record, kind);
  let score = 0;
  for (const term of terms) {
    if (text.includes(term)) score += term.length >= 5 ? 2 : 1;
  }
  const title = normalise(
    kind === "film" ? record.title :
    kind === "organization" ? record.organization_name : kind === "ip" ? record.ip_name : record.event_name
  );
  const phrase = terms.join(" ");
  if (phrase.length > 2 && title.includes(phrase)) score += 5;
  return score;
}

async function fetchJson(url, timeoutMs = 8000) {
  const response = await fetch(url, {
    method: "GET",
    headers: { "Accept": "application/json" },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error(`AnimaSipar API returned HTTP ${response.status}`);
  const data = await response.json();
  if (!data || data.ok !== true) throw new Error("AnimaSipar API returned an unexpected response");
  return data;
}

function mergeRows(target, rows, idField) {
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = row?.[idField];
    if (id && !target.has(id)) target.set(id, row);
  }
}

function makeFilmRecord(row, apiBase) {
  const links = [];
  addSourceLink(links, "Tonton resmi", row.official_watch_url);
  addSourceLink(links, "Trailer", row.trailer_url);
  addSourceLink(links, "Sumber poster", row.poster_source_url);
  const id = String(row.film_id || "");
  return {
    kind: "film",
    id,
    title: row.title || "",
    year: row.release_year ?? row.year_or_period_note ?? null,
    format: row.production_category ?? null,
    synopsis: row.synopsis ?? null,
    creators: row.legacy_creator_text ?? null,
    studios: row.legacy_studio_text ?? null,
    verification_status: row.verification_status,
    source_label: row.source_label ?? null,
    archive_url: `${apiBase}/api/v1/films/${encodeURIComponent(id)}`,
    source_links: links
  };
}

function makeOrganizationRecord(row, apiBase) {
  const links = [];
  addSourceLink(links, "Website resmi", row.official_website);
  addSourceLink(links, "Sumber identitas/logo", row.logo_source_url);
  for (const item of row.social_links || []) {
    addSourceLink(links, item.provider || "Tautan sosial", item.url);
  }
  const id = String(row.organization_id || "");
  const queryUrl = new URL(`${apiBase}/api/v1/organizations`);
  queryUrl.searchParams.set("q", row.organization_name || "");
  queryUrl.searchParams.set("limit", "10");
  return {
    kind: "organization",
    id,
    name: row.organization_name || "",
    group: row.organization_group ?? null,
    type: row.organization_type ?? null,
    foundation_year: row.foundation_year ?? null,
    location: row.address || row.city_or_base || null,
    verification_status: row.verification_status,
    archive_url: queryUrl.toString(),
    source_links: links
  };
}

function makeIpRecord(row, apiBase) {
  const links = [];
  addSourceLink(links, row.source_title || "Sumber IP", row.source_url);
  const slug = String(row.ip_slug || "");
  return {
    kind: "ip", id: String(row.ip_id || ""), name: row.ip_name || "",
    stage: row.ip_stage ?? null, type: row.ip_type ?? null,
    category: row.ip_category ?? null, year: row.first_release_year ?? null,
    creator: row.creator_name ?? null, owner: row.owner_organization_name ?? null,
    status: row.status ?? null, description: row.description ?? null,
    verification_status: row.verification_status,
    archive_url: slug ? `${apiBase}/api/v1/ips/${encodeURIComponent(slug)}` : `${apiBase}/api/v1/ips`,
    source_links: links
  };
}

function makeEventRecord(row, apiBase) {
  const links = [];
  addSourceLink(links, "Halaman resmi acara", row.official_url);
  addSourceLink(links, "Sumber poster acara", row.poster_source_url);
  const id = String(row.event_id || "");
  return {
    kind: "event",
    id,
    name: row.event_name || "",
    type: row.event_type ?? null,
    start_date: row.start_date ?? null,
    end_date: row.end_date ?? null,
    status: row.status ?? null,
    location: row.venue_or_address || row.city_or_region || null,
    organizer: row.organizer_name_legacy ?? null,
    verification_status: row.verification_status,
    archive_url: `${apiBase}/api/v1/events?limit=200`,
    source_links: links
  };
}

function shouldSearchOrganizations(message) {
  return /studio|organisasi|komunitas|kampus|universitas|sekolah|pendidikan|creator|kreator/i.test(message);
}

function organizationGroup(message) {
  if (/komunitas/i.test(message)) return "community";
  if (/kampus|universitas|sekolah|pendidikan/i.test(message)) return "education";
  if (/studio/i.test(message)) return "studio";
  return "";
}

function shouldSearchIps(message) {
  return /\bip\b|intellectual property|kekayaan intelektual|properti intelektual|karakter|franchise|waralaba|serial animasi|game|gim/i.test(message);
}

function shouldSearchEvents(message) {
  return /festival|acara|event|pameran|screening|pemutaran|lomba|kompetisi/i.test(message);
}

export async function retrieveArchiveContext(message, env) {
  const apiBase = String(env.ANIMASIPAR_API || DEFAULT_API).replace(/\/$/, "");
  const { terms, year } = extractSearchTerms(message);
  const broadOverview = /sejarah|perjalanan|perkembangan|gambaran|ringkasan|overview|history|journey|evolusi|semua karya|seluruh arsip/i.test(message);
  const searchTerms = broadOverview ? [] : terms;
  const failures = [];
  const filmMap = new Map();
  const organizationMap = new Map();
  const eventMap = new Map();
  const ipMap = new Map();

  const jobs = [];
  if (broadOverview) {
    jobs.push(
      fetchJson(`${apiBase}/api/v1/films?limit=100`)
        .then((data) => mergeRows(filmMap, data.results, "film_id"))
        .catch((error) => failures.push({ source: "films", error: error.message }))
    );
    jobs.push(
      fetchJson(`${apiBase}/api/v1/organizations?limit=200`)
        .then((data) => mergeRows(organizationMap, data.results, "organization_id"))
        .catch((error) => failures.push({ source: "organizations", error: error.message }))
    );
    jobs.push(
      fetchJson(`${apiBase}/api/v1/events?limit=200`)
        .then((data) => mergeRows(eventMap, data.results, "event_id"))
        .catch((error) => failures.push({ source: "events", error: error.message }))
    );
    jobs.push(
      fetchJson(`${apiBase}/api/v1/ips?limit=200`)
        .then((data) => mergeRows(ipMap, data.results, "ip_id"))
        .catch((error) => failures.push({ source: "ips", error: error.message }))
    );
  } else if (searchTerms.length) {
    for (const term of searchTerms) {
      const params = new URLSearchParams({ q: term, limit: "30" });
      jobs.push(
        fetchJson(`${apiBase}/api/v1/films?${params}`)
          .then((data) => mergeRows(filmMap, data.results, "film_id"))
          .catch((error) => failures.push({ source: "films", error: error.message }))
      );
    }
  } else if (year) {
    const params = new URLSearchParams({ year_from: year, year_to: year, limit: "100" });
    jobs.push(
      fetchJson(`${apiBase}/api/v1/films?${params}`)
        .then((data) => mergeRows(filmMap, data.results, "film_id"))
        .catch((error) => failures.push({ source: "films", error: error.message }))
    );
  } else {
    jobs.push(
      fetchJson(`${apiBase}/api/v1/films?limit=40`)
        .then((data) => mergeRows(filmMap, data.results, "film_id"))
        .catch((error) => failures.push({ source: "films", error: error.message }))
    );
  }

  if (!broadOverview && (searchTerms.length || shouldSearchOrganizations(message))) {
    const group = organizationGroup(message);
    if (searchTerms.length) {
      for (const term of searchTerms) {
        const params = new URLSearchParams({ q: term, limit: "60" });
        if (group) params.set("group", group);
        jobs.push(
          fetchJson(`${apiBase}/api/v1/organizations?${params}`)
            .then((data) => mergeRows(organizationMap, data.results, "organization_id"))
            .catch((error) => failures.push({ source: "organizations", error: error.message }))
        );
      }
    } else {
      const params = new URLSearchParams({ group: group || "studio", limit: "100" });
      jobs.push(
        fetchJson(`${apiBase}/api/v1/organizations?${params}`)
          .then((data) => mergeRows(organizationMap, data.results, "organization_id"))
          .catch((error) => failures.push({ source: "organizations", error: error.message }))
      );
    }
  }

  if (!broadOverview && shouldSearchEvents(message)) {
    jobs.push(
      fetchJson(`${apiBase}/api/v1/events?limit=200`)
        .then((data) => mergeRows(eventMap, data.results, "event_id"))
        .catch((error) => failures.push({ source: "events", error: error.message }))
    );
  }

  if (!broadOverview && shouldSearchIps(message)) {
    const ipTerms = searchTerms.filter((term) => !["ip","intellectual","property","kekayaan","intelektual","properti","karakter","franchise","waralaba","serial","game","gim"].includes(term));
    if (ipTerms.length) {
      for (const term of ipTerms) {
        const params = new URLSearchParams({ q: term, limit: "60" });
        jobs.push(
          fetchJson(`${apiBase}/api/v1/ips?${params}`)
            .then((data) => mergeRows(ipMap, data.results, "ip_id"))
            .catch((error) => failures.push({ source: "ips", error: error.message }))
        );
      }
    } else {
      jobs.push(
        fetchJson(`${apiBase}/api/v1/ips?limit=100`)
          .then((data) => mergeRows(ipMap, data.results, "ip_id"))
          .catch((error) => failures.push({ source: "ips", error: error.message }))
      );
    }
  }

  await Promise.all(jobs);

  const films = [...filmMap.values()]
    .filter((row) => row.verification_status === "verified")
    .map((row) => ({ score: scoreRecord(row, "film", searchTerms), record: makeFilmRecord(row, apiBase) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);

  const organizations = [...organizationMap.values()]
    .filter((row) => row.verification_status === "verified")
    .map((row) => ({ score: scoreRecord(row, "organization", searchTerms), record: makeOrganizationRecord(row, apiBase) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  const events = [...eventMap.values()]
    .filter((row) => row.verification_status === "verified")
    .map((row) => ({ score: scoreRecord(row, "event", searchTerms), record: makeEventRecord(row, apiBase) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  const ips = [...ipMap.values()]
    .filter((row) => row.verification_status === "verified" && row.publication_status === "published")
    .map((row) => ({ score: scoreRecord(row, "ip", searchTerms), record: makeIpRecord(row, apiBase) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  const records = [...films, ...organizations, ...events, ...ips]
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_CONTEXT_RECORDS)
    .map((item) => item.record);

  return { records, failures, query_terms: searchTerms };
}

function allowRequest(ip) {
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.started_at >= REQUEST_WINDOW_MS) {
    rateBuckets.set(ip, { started_at: now, count: 1 });
    if (rateBuckets.size > 1000) {
      for (const [key, value] of rateBuckets) {
        if (now - value.started_at >= REQUEST_WINDOW_MS) rateBuckets.delete(key);
      }
    }
    return true;
  }
  bucket.count += 1;
  return bucket.count <= REQUEST_LIMIT;
}

function sourceList(records) {
  return records.map((record) => ({
    kind: record.kind,
    id: record.id,
    title: record.title || record.name || "",
    archive_url: record.archive_url,
    source_links: record.source_links || []
  }));
}

async function answerWithAI(message, records, env, previousQuestions = []) {
  const model = String(env.AI_MODEL || DEFAULT_MODEL);
  const prompt = [
    "Pertanyaan pengguna saat ini:",
    message,
    "",
    "Pertanyaan pengguna sebelumnya (hanya untuk memahami rujukan/pronomina; bukan bukti fakta):",
    previousQuestions.length ? previousQuestions.join("\n") : "Tidak ada.",
    "",
    "Konteks arsip AnimaSipar (JSON). Gunakan hanya record ini sebagai bukti:",
    JSON.stringify(records)
  ].join("\n");

  const result = await env.AI.run(model, {
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: prompt }
    ],
    max_tokens: 700,
    temperature: 0.2
  });

  const answer = result?.response ??
    result?.choices?.[0]?.message?.content ??
    result?.output_text ??
    "";
  return typeof answer === "string" ? answer.trim() : "";
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const url = new URL(request.url);

    if (!originAllowed(origin, env)) {
      return json({ ok: false, error: "Origin tidak diizinkan." }, 403, "", env);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: responseHeaders(origin, env) });
    }

    if (url.pathname === "/health" || url.pathname === "/api/health") {
      return json({
        ok: true,
        service: "siparaloka-ai",
        archive_source: "AnimaSipar public API",
        ai_model: String(env.AI_MODEL || DEFAULT_MODEL)
      }, 200, origin, env);
    }

    if (url.pathname === "/diagnostics/archive" && request.method === "GET") {
      const query = String(url.searchParams.get("q") || "Nussa").trim().slice(0, 160);
      try {
        const context = await retrieveArchiveContext(query, env);
        const apiBaseRaw = String(env.ANIMASIPAR_API || DEFAULT_API);
        const apiBase = apiBaseRaw.endsWith("/") ? apiBaseRaw.slice(0, -1) : apiBaseRaw;
        return json({
          ok: true,
          api_base: (() => { try { return new URL(apiBase).origin; } catch { return "invalid"; } })(),
          query,
          query_terms: context.query_terms,
          records_count: context.records.length,
          records: context.records.map((record) => ({ kind: record.kind, id: record.id, title: record.title || record.name || "" })),
          failures: context.failures.map((item) => ({ source: item.source, error: String(item.error || "").slice(0, 240) }))
        }, 200, origin, env);
      } catch (error) {
        return json({
          ok: false,
          error: String(error?.message || error).slice(0, 240)
        }, 502, origin, env);
      }
    }

    const knowledgeResponse = await handleKnowledgeRequest(request, env, url);
    if (knowledgeResponse) return knowledgeResponse;

    if (url.pathname !== "/api/ask") {
      return json({ ok: false, error: "Endpoint tidak ditemukan." }, 404, origin, env);
    }
    if (request.method !== "POST") {
      return json({ ok: false, error: "Gunakan POST untuk bertanya." }, 405, origin, env);
    }

    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (!allowRequest(ip)) {
      return json({ ok: false, error: "Terlalu banyak pertanyaan. Coba lagi sebentar." }, 429, origin, env);
    }

    const contentType = request.headers.get("Content-Type") || "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return json({ ok: false, error: "Kirim pertanyaan sebagai application/json." }, 415, origin, env);
    }

    const rawBody = await request.text();
    if (rawBody.length > 6000) {
      return json({ ok: false, error: "Ukuran permintaan terlalu besar." }, 413, origin, env);
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return json({ ok: false, error: "Format JSON tidak valid." }, 400, origin, env);
    }

    const message = typeof body?.message === "string" ? body.message.trim() : "";
    if (!message) {
      return json({ ok: false, error: "Pertanyaan tidak boleh kosong." }, 400, origin, env);
    }
    if (message.length > MAX_MESSAGE_LENGTH) {
      return json({ ok: false, error: `Pertanyaan maksimal ${MAX_MESSAGE_LENGTH} karakter.` }, 400, origin, env);
    }

    const previousQuestions = Array.isArray(body.history)
      ? body.history
          .filter((item) => item && item.role === "user" && typeof item.content === "string")
          .map((item) => item.content.trim().slice(0, 300))
          .filter((item) => item && item !== message)
          .slice(-3)
      : [];
    const retrievalMessage = [...previousQuestions, message].join(" ").slice(0, 1600);

    if (!env.AI || typeof env.AI.run !== "function") {
      return json({ ok: false, error: "Layanan AI belum dikonfigurasi di Siparaloka." }, 503, origin, env);
    }

    let context;
    try {
      context = await retrieveArchiveContext(retrievalMessage, env);
    } catch {
      return json({ ok: false, error: "Sumber arsip sedang tidak bisa diakses. Coba lagi nanti." }, 502, origin, env);
    }

    if (!context.records.length) {
      const failedSources = context.failures.map((item) => item.source);
      if (failedSources.length > 0) {
        return json({ ok: false, error: "Sumber arsip sedang tidak bisa diakses. Jawaban tidak dibuat agar tidak menebak." }, 502, origin, env);
      }
      return json({
        ok: true,
        answer: "Tidak ada di arsip.",
        sources: [],
        meta: { records_used: 0, query_terms: context.query_terms }
      }, 200, origin, env);
    }

    try {
      const answer = await answerWithAI(message, context.records, env, previousQuestions);
      if (!answer) {
        return json({ ok: false, error: "Model AI tidak menghasilkan jawaban." }, 502, origin, env);
      }
      return json({
        ok: true,
        answer,
        sources: sourceList(context.records),
        meta: {
          records_used: context.records.length,
          query_terms: context.query_terms,
          source_warnings: context.failures.map((item) => item.source),
          followup_context_used: previousQuestions.length > 0
        }
      }, 200, origin, env);
    } catch {
      return json({ ok: false, error: "Layanan AI gagal memproses pertanyaan. Coba lagi nanti." }, 502, origin, env);
    }
  }
};
