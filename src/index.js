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


export async function retrieveKnowledgeContext(message,env){
  if(!env.KB_DB)return {records:[],failures:[],query_terms:[]};
  const {terms}=extractSearchTerms(message);
  const clauses=terms.map(()=>"(LOWER(d.title) LIKE ? OR LOWER(d.summary) LIKE ? OR LOWER(d.curated_content) LIKE ? OR EXISTS (SELECT 1 FROM kb_claims c WHERE c.document_id=d.document_id AND c.status='verified' AND c.is_example=0 AND LOWER(c.claim_text) LIKE ?) OR EXISTS (SELECT 1 FROM kb_quotes q WHERE q.document_id=d.document_id AND q.verification_status='verified' AND q.is_example=0 AND LOWER(q.quote_text) LIKE ?) OR EXISTS (SELECT 1 FROM kb_document_topics dt JOIN kb_topics t ON t.topic_id=dt.topic_id WHERE dt.document_id=d.document_id AND (LOWER(t.slug) LIKE ? OR LOWER(t.label) LIKE ?)))");
  const params=terms.flatMap(term=>{
    const pattern="%"+term+"%";
    return [pattern,pattern,pattern,pattern,pattern,pattern,pattern];
  });
  const matchSql=clauses.length?" AND ("+clauses.join(" OR ")+")":"";
  try{
    const docs=await env.KB_DB.prepare(
      "SELECT d.* FROM kb_documents d WHERE d.verification_status='verified' AND d.publication_status='published' AND d.is_example=0"+matchSql+
      " ORDER BY d.updated_at DESC,d.document_id ASC LIMIT 6"
    ).bind(...params).all();
    const rows=docs.results||[];
    if(!rows.length)return {records:[],failures:[],query_terms:terms};
    const ids=rows.map(row=>row.document_id);
    const marks=ids.map(()=>"?").join(",");
    const [sourceResult,topicResult,claimResult,quoteResult,metricResult]=await Promise.all([
      env.KB_DB.prepare(
        "SELECT ds.document_id,s.source_id,s.title,s.canonical_url,s.publisher,s.source_type,ds.relation FROM kb_document_sources ds JOIN kb_sources s ON s.source_id=ds.source_id WHERE ds.document_id IN ("+marks+") AND s.is_example=0"
      ).bind(...ids).all(),
      env.KB_DB.prepare(
        "SELECT dt.document_id,t.slug,t.label,t.domain FROM kb_document_topics dt JOIN kb_topics t ON t.topic_id=dt.topic_id WHERE dt.document_id IN ("+marks+") AND t.is_example=0"
      ).bind(...ids).all(),
      env.KB_DB.prepare(
        "SELECT c.document_id,c.claim_id,c.claim_type,c.claim_text,c.status,cs.source_id,s.title AS source_title,s.canonical_url AS source_url,cs.locator,cs.evidence_note FROM kb_claims c LEFT JOIN kb_claim_sources cs ON cs.claim_id=c.claim_id LEFT JOIN kb_sources s ON s.source_id=cs.source_id WHERE c.document_id IN ("+marks+") AND c.status='verified' AND c.is_example=0 ORDER BY c.document_id,c.claim_id"
      ).bind(...ids).all(),
      env.KB_DB.prepare(
        "SELECT q.document_id,q.quote_id,q.speaker_name,q.speaker_role,q.quote_text,q.original_language,q.translation,q.context,q.quote_type,q.quoted_at,s.title AS source_title,s.canonical_url AS source_url FROM kb_quotes q JOIN kb_sources s ON s.source_id=q.source_id WHERE q.document_id IN ("+marks+") AND q.verification_status='verified' AND q.is_example=0 ORDER BY q.document_id,q.quote_id"
      ).bind(...ids).all(),
      env.KB_DB.prepare(
        "SELECT m.metric_id,m.entity_type,m.entity_id,m.entity_label,m.metric_name,m.value,m.unit,m.platform,m.period_start,m.period_end,m.measured_at,m.source_id,m.methodology,m.comparability_note,s.title AS source_title,s.canonical_url AS source_url FROM kb_metrics m JOIN kb_sources s ON s.source_id=m.source_id WHERE m.source_id IN (SELECT ds.source_id FROM kb_document_sources ds WHERE ds.document_id IN ("+marks+")) AND m.verification_status='verified' AND m.is_example=0 ORDER BY m.measured_at DESC,m.metric_id"
      ).bind(...ids).all()
    ]);
    const group=(items,key)=>items.reduce((map,item)=>{
      if(!map.has(item[key]))map.set(item[key],[]);
      map.get(item[key]).push(item);
      return map;
    },new Map());
    const sourcesByDoc=group(sourceResult.results||[],"document_id");
    const topicsByDoc=group(topicResult.results||[],"document_id");
    const claimsByDoc=group(claimResult.results||[],"document_id");
    const quotesByDoc=group(quoteResult.results||[],"document_id");
    const metricsBySource=group(metricResult.results||[],"source_id");
    const records=rows.map(row=>{
      const links=[];
      for(const source of sourcesByDoc.get(row.document_id)||[]){
        addSourceLink(links,source.title||source.publisher||"Sumber pengetahuan",source.canonical_url);
      }
      const claimsMap=new Map();
      for(const claim of claimsByDoc.get(row.document_id)||[]){
        if(!claimsMap.has(claim.claim_id)){
          claimsMap.set(claim.claim_id,{
            claim_id:claim.claim_id,claim_type:claim.claim_type,claim_text:claim.claim_text,
            status:claim.status,evidence:[]
          });
        }
        if(claim.source_id){
          claimsMap.get(claim.claim_id).evidence.push({
            source_id:claim.source_id,title:claim.source_title,url:claim.source_url,
            locator:claim.locator,evidence_note:claim.evidence_note
          });
          addSourceLink(links,claim.source_title||"Bukti klaim",claim.source_url);
        }
      }
      const topics=(topicsByDoc.get(row.document_id)||[]).map(item=>({slug:item.slug,label:item.label,domain:item.domain}));
      const quotes=(quotesByDoc.get(row.document_id)||[]).slice(0,6).map(item=>{
        addSourceLink(links,item.source_title||"Sumber kutipan",item.source_url);
        return {
          quote_id:item.quote_id,speaker_name:item.speaker_name,speaker_role:item.speaker_role,
          quote_text:item.quote_text,original_language:item.original_language,
          translation:item.translation,context:item.context,quote_type:item.quote_type,
          quoted_at:item.quoted_at,source_title:item.source_title,source_url:item.source_url
        };
      });
      const metricIds=new Set();
      const metrics=[];
      for(const source of sourcesByDoc.get(row.document_id)||[]){
        for(const item of metricsBySource.get(source.source_id)||[]){
          if(metricIds.has(item.metric_id))continue;
          metricIds.add(item.metric_id);
          metrics.push({
            metric_id:item.metric_id,entity_type:item.entity_type,entity_id:item.entity_id,
            entity_label:item.entity_label,metric_name:item.metric_name,value:item.value,
            unit:item.unit,platform:item.platform,period_start:item.period_start,
            period_end:item.period_end,measured_at:item.measured_at,
            methodology:item.methodology,comparability_note:item.comparability_note
          });
          addSourceLink(links,item.source_title||"Sumber metrik",item.source_url);
        }
      }
      return {
        kind:"knowledge_document",
        id:row.document_id,
        title:row.title,
        document_type:row.document_type,
        primary_domain:row.primary_domain,
        language:row.language,
        summary:row.summary,
        curated_content:String(row.curated_content||"").slice(0,9000),
        topics,
        claims:[...claimsMap.values()].slice(0,10),
        quotes,
        metrics:metrics.slice(0,12),
        verification_status:row.verification_status,
        publication_status:row.publication_status,
        archive_url:"https://siparaloka-ai.augies270.workers.dev/api/v1/knowledge/"+encodeURIComponent(row.document_id),
        source_links:links.slice(0,12)
      };
    });
    return {records,failures:[],query_terms:terms};
  }catch(error){
    return {records:[],failures:[{source:"knowledge_base",error:String(error?.message||error).slice(0,200)}],query_terms:terms};
  }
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
    "Konteks riset gabungan AnimaSipar dan Siparaloka Knowledge Base (JSON). Hanya dokumen verified/published yang disertakan; bedakan fact, opinion, interpretation, disputed_claim. Gunakan hanya record ini sebagai bukti:",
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

    const [archiveResult,knowledgeResult]=await Promise.allSettled([
      retrieveArchiveContext(retrievalMessage,env),
      retrieveKnowledgeContext(retrievalMessage,env)
    ]);
    const archive=archiveResult.status==="fulfilled"?archiveResult.value:{records:[],failures:[{source:"archive"}],query_terms:[]};
    const knowledge=knowledgeResult.status==="fulfilled"?knowledgeResult.value:{records:[],failures:[{source:"knowledge_base"}],query_terms:[]};
    const uniqueRecords=new Map();
    for(const record of [...knowledge.records,...archive.records]){
      const key=String(record.kind||"record")+":"+String(record.id||record.title||uniqueRecords.size);
      if(!uniqueRecords.has(key))uniqueRecords.set(key,record);
    }
    const records=[...uniqueRecords.values()].slice(0,MAX_CONTEXT_RECORDS);
    const failures=[...archive.failures,...knowledge.failures];
    const queryTerms=[...new Set([...(knowledge.query_terms||[]),...(archive.query_terms||[])])];

    if(!records.length){
      if(failures.length>0){
        return json({ok:false,error:"Sumber pengetahuan sedang tidak bisa diakses. Jawaban tidak dibuat agar tidak menebak."},502,origin,env);
      }
      return json({
        ok:true,answer:"Tidak ada di arsip.",sources:[],
        meta:{records_used:0,archive_records_used:0,knowledge_records_used:0,query_terms:queryTerms}
      },200,origin,env);
    }

    try{
      const answer=await answerWithAI(message,records,env,previousQuestions);
      if(!answer)return json({ok:false,error:"Model AI tidak menghasilkan jawaban."},502,origin,env);
      return json({
        ok:true,
        answer,
        sources:sourceList(records),
        meta:{
          records_used:records.length,
          archive_records_used:archive.records.length,
          knowledge_records_used:knowledge.records.length,
          query_terms:queryTerms,
          source_warnings:failures.map(item=>item.source),
          followup_context_used:previousQuestions.length>0
        }
      },200,origin,env);
    }catch{
      return json({ok:false,error:"Layanan AI gagal memproses pertanyaan. Coba lagi nanti."},502,origin,env);
    }
  }
};
