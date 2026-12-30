const DOMAINS = new Set([
  "history","works_and_ip","people_and_credits","studios_and_organizations",
  "education_and_workforce","industry_and_economy","issues_and_policy",
  "audience_and_popularity","festivals_and_awards","production_and_technology",
  "interviews_and_quotes","culture_and_community","glossary_and_reference","research_and_reports"
]);
const DOCUMENT_TYPES = new Set([
  "historical_article","timeline_entry","news_article","industry_report","academic_research",
  "interview","quote","opinion","issue_brief","case_study","technical_guide",
  "event_announcement","award_result","popularity_snapshot","glossary_entry",
  "oral_history","official_statement","other"
]);
const SOURCE_TYPES = new Set([
  "official_primary","personal_primary","editorial_secondary","academic","community_public","data_aggregator"
]);
const CLAIM_TYPES = new Set(["fact","opinion","interpretation","forecast","metric","disputed_claim"]);
const VERIFICATION = new Set(["unverified","needs_review","verified","disputed","rejected"]);
const RIGHTS = new Set(["unknown","metadata_only","summary_allowed","short_quote_allowed","licensed_copy","restricted"]);
const MAX_BODY_BYTES = 750000;
const MAX_BATCH_STATEMENTS = 90;

function response(request,data,status=200){
  const headers=new Headers({
    "Content-Type":"application/json; charset=utf-8",
    "Cache-Control":"no-store",
    "X-Content-Type-Options":"nosniff",
    "Vary":"Origin"
  });
  const origin=request.headers.get("Origin");
  if(origin)headers.set("Access-Control-Allow-Origin",origin);
  return new Response(JSON.stringify(data),{status,headers});
}
function fail(request,message,status=400,code="invalid_request"){
  return response(request,{ok:false,error:message,code},status);
}
function isObject(value){return Boolean(value)&&typeof value==="object"&&!Array.isArray(value);}
function cleanText(value,max=2000){
  if(typeof value!=="string")return "";
  return value.trim().slice(0,max);
}
function optionalText(value,max=2000){
  const text=cleanText(value,max);
  return text||null;
}
function isHttpsUrl(value){
  try{return new URL(String(value||"")).protocol==="https:";}catch{return false;}
}
function makeId(prefix){
  return prefix+crypto.randomUUID();
}
function nowIso(){return new Date().toISOString();}
function toJson(value,fallback){
  return JSON.stringify(value===undefined?fallback:value);
}
function parseJson(value,fallback){
  try{return JSON.parse(value);}catch{return fallback;}
}
function constantTimeEqual(left,right){
  const a=new TextEncoder().encode(String(left));
  const b=new TextEncoder().encode(String(right));
  let diff=a.length^b.length;
  const length=Math.max(a.length,b.length);
  for(let i=0;i<length;i++)diff|=(a[i]||0)^(b[i]||0);
  return diff===0;
}
function publicDocument(row){
  return {
    document_id:row.document_id,
    title:row.title,
    document_type:row.document_type,
    primary_domain:row.primary_domain,
    language:row.language,
    summary:row.summary,
    curated_content:row.curated_content||"",
    published_at:row.published_at,
    event_date:parseJson(row.event_date_json,null),
    last_checked_at:row.last_checked_at,
    version:row.version,
    source:{source_id:row.source_id,title:row.source_title,url:row.source_url,publisher:row.source_publisher}
  };
}
function parseImportPayload(payload){
  const names=["sources","documents","claims","quotes","metrics","topics"];
  const output={};
  for(const name of names){
    if(payload[name]===undefined)output[name]=[];
    else if(!Array.isArray(payload[name]))return {error:name+" harus berupa array."};
    else output[name]=payload[name];
  }
  const counts=Object.values(output).reduce((sum,items)=>sum+items.length,0);
  if(counts===0)return {error:"Impor kosong. Sertakan minimal satu sumber atau dokumen."};
  if(output.sources.length>40||output.documents.length>30||output.claims.length>60||
    output.quotes.length>30||output.metrics.length>30||output.topics.length>40){
    return {error:"Batch terlalu besar. Bagi impor menjadi batch yang lebih kecil."};
  }
  if([...output.sources,...output.documents,...output.claims,...output.quotes,...output.metrics,...output.topics].some(item=>!isObject(item))){
    return {error:"Semua item impor harus berupa object JSON."};
  }
  if([...output.sources,...output.documents,...output.claims,...output.quotes,...output.metrics,...output.topics].some(item=>item.is_example===true)){
    return {error:"Data contoh (is_example=true) tidak boleh diimpor ke Knowledge Base produksi."};
  }
  for(const source of output.sources){
    if(!isHttpsUrl(source.canonical_url)||!cleanText(source.title,500)||!cleanText(source.publisher,250)||
      !SOURCE_TYPES.has(source.source_type)||!cleanText(source.publisher_domain,253)){
      return {error:"Sumber wajib memiliki canonical_url HTTPS, title, publisher, source_type, dan publisher_domain yang valid."};
    }
  }
  for(const topic of output.topics){
    if(!cleanText(topic.slug,120)||!cleanText(topic.label,120)||!cleanText(topic.description,1000)||
      !DOMAINS.has(topic.domain)){
      return {error:"Topik wajib memiliki slug, label, deskripsi, dan domain yang valid."};
    }
  }
  for(const document of output.documents){
    if(!cleanText(document.title,500)||!DOCUMENT_TYPES.has(document.document_type)||
      !DOMAINS.has(document.primary_domain)||!cleanText(document.summary,3000)||
      !cleanText(document.canonical_source_id,100)){
      return {error:"Dokumen wajib memiliki title, document_type, primary_domain, summary, dan canonical_source_id yang valid."};
    }
    if(document.curated_content!==undefined&&
      (typeof document.curated_content!=="string"||document.curated_content.length>50000)){
      return {error:"curated_content harus berupa teks maksimal 50.000 karakter."};
    }
    if(document.content_rights&&!new Set(["metadata_and_summary_only","short_quotes_permitted","licensed_copy","external_link_only","restricted"]).has(document.content_rights)){
      return {error:"content_rights dokumen tidak dikenal."};
    }
  }
  for(const claim of output.claims){
    if(!cleanText(claim.document_id,100)||!CLAIM_TYPES.has(claim.claim_type)||
      !cleanText(claim.claim_text,2000)||!Array.isArray(claim.evidence)||claim.evidence.length===0){
      return {error:"Klaim wajib memiliki document_id, claim_type, claim_text, dan minimal satu bukti."};
    }
  }
  for(const quote of output.quotes){
    if(!cleanText(quote.document_id,100)||!cleanText(quote.source_id,100)||
      !cleanText(quote.speaker_name,250)||!cleanText(quote.quote_text,500)||
      !cleanText(quote.context,1500)||quote.quote_text.length>500){
      return {error:"Kutipan wajib memiliki dokumen, sumber, pembicara, teks maksimal 500 karakter, dan konteks."};
    }
  }
  for(const metric of output.metrics){
    if(!cleanText(metric.source_id,100)||!cleanText(metric.entity_label,250)||
      !cleanText(metric.metric_name,120)||!Number.isFinite(Number(metric.value))||
      Number(metric.value)<0||!cleanText(metric.unit,80)||!cleanText(metric.platform,120)||
      !cleanText(metric.methodology,1500)){
      return {error:"Metrik wajib memiliki sumber, entitas, nama metrik, nilai non-negatif, satuan, platform, dan metodologi."};
    }
  }
  return {data:output};
}

async function publicList(request,env,url){
  const db=env.KB_DB;
  const params=[];
  const where=["d.verification_status='verified'","d.publication_status='published'","d.is_example=0"];
  const q=cleanText(url.searchParams.get("q"),120);
  const domain=cleanText(url.searchParams.get("domain"),80);
  const type=cleanText(url.searchParams.get("type"),80);
  if(q){
    where.push("(d.title LIKE ? OR d.summary LIKE ? OR d.curated_content LIKE ?)");
    const needle="%"+q+"%";
    params.push(needle,needle,needle);
  }
  if(domain&&DOMAINS.has(domain)){where.push("d.primary_domain=?");params.push(domain);}
  if(type&&DOCUMENT_TYPES.has(type)){where.push("d.document_type=?");params.push(type);}
  const limit=Math.min(50,Math.max(1,Number.parseInt(url.searchParams.get("limit")||"20",10)||20));
  const offset=Math.max(0,Number.parseInt(url.searchParams.get("offset")||"0",10)||0);
  const sql="SELECT d.*,s.source_id,s.title AS source_title,s.canonical_url AS source_url,s.publisher AS source_publisher "+
    "FROM kb_documents d JOIN kb_sources s ON s.source_id=d.canonical_source_id "+
    "WHERE "+where.join(" AND ")+" ORDER BY COALESCE(d.published_at,d.created_at) DESC,d.document_id ASC LIMIT ? OFFSET ?";
  params.push(limit,offset);
  try{
    const result=await db.prepare(sql).bind(...params).all();
    return response(request,{ok:true,count:(result.results||[]).length,limit,offset,results:(result.results||[]).map(publicDocument)});
  }catch(error){
    return fail(request,"Knowledge Base belum siap. Pastikan migrasi D1 sudah diterapkan.",503,"knowledge_database_not_ready");
  }
}

async function publicDetail(request,env,documentId){
  try{
    const row=await env.KB_DB.prepare(
      "SELECT d.*,s.source_id,s.title AS source_title,s.canonical_url AS source_url,s.publisher AS source_publisher "+
      "FROM kb_documents d JOIN kb_sources s ON s.source_id=d.canonical_source_id "+
      "WHERE d.document_id=? AND d.verification_status='verified' AND d.publication_status='published' AND d.is_example=0"
    ).bind(documentId).first();
    if(!row)return fail(request,"Dokumen tidak ditemukan.",404,"not_found");
    const [sourcesResult,topicsResult,claimsResult]=await Promise.all([
      env.KB_DB.prepare("SELECT s.source_id,s.title,s.canonical_url,s.publisher,s.source_type,s.published_at,ds.relation FROM kb_document_sources ds JOIN kb_sources s ON s.source_id=ds.source_id WHERE ds.document_id=? AND s.is_example=0").bind(documentId).all(),
      env.KB_DB.prepare("SELECT t.slug,t.label,t.domain FROM kb_document_topics dt JOIN kb_topics t ON t.topic_id=dt.topic_id WHERE dt.document_id=?").bind(documentId).all(),
      env.KB_DB.prepare("SELECT c.claim_id,c.claim_type,c.claim_text,c.status,cs.source_id,s.title AS source_title,s.canonical_url AS source_url,cs.locator,cs.evidence_note FROM kb_claims c JOIN kb_claim_sources cs ON cs.claim_id=c.claim_id JOIN kb_sources s ON s.source_id=cs.source_id WHERE c.document_id=? AND c.status='verified' AND c.is_example=0 ORDER BY c.claim_id").bind(documentId).all()
    ]);
    const claims=new Map();
    for(const item of claimsResult.results||[]){
      if(!claims.has(item.claim_id))claims.set(item.claim_id,{claim_id:item.claim_id,claim_type:item.claim_type,claim_text:item.claim_text,evidence:[]});
      claims.get(item.claim_id).evidence.push({source_id:item.source_id,title:item.source_title,url:item.source_url,locator:item.locator,evidence_note:item.evidence_note});
    }
    return response(request,{
      ok:true,
      result:{
        ...publicDocument(row),
        sources:sourcesResult.results||[],
        topics:topicsResult.results||[],
        claims:[...claims.values()]
      }
    });
  }catch(error){
    return fail(request,"Knowledge Base belum siap. Pastikan migrasi D1 sudah diterapkan.",503,"knowledge_database_not_ready");
  }
}

function requireAdmin(request,env){
  if(!env.KB_ADMIN_TOKEN)return {response:fail(request,"Token admin Knowledge Base belum dikonfigurasi.",503,"admin_not_configured")};
  const header=request.headers.get("Authorization")||"";
  const token=header.startsWith("Bearer ")?header.slice(7):"";
  if(!token||!constantTimeEqual(token,env.KB_ADMIN_TOKEN))return {response:fail(request,"Autentikasi admin gagal.",401,"unauthorized")};
  if(!env.KB_DB)return {response:fail(request,"Database Knowledge Base belum terhubung.",503,"knowledge_database_not_configured")};
  return {ok:true};
}
function insert(sql,values){return {sql,values};}
function prepared(db,item){return db.prepare(item.sql).bind(...item.values);}

async function importBatch(request,env){
  const contentType=request.headers.get("Content-Type")||"";
  if(!contentType.toLowerCase().includes("application/json"))return fail(request,"Impor harus dikirim sebagai application/json.",415,"unsupported_media_type");
  const raw=await request.text();
  if(new TextEncoder().encode(raw).length>MAX_BODY_BYTES)return fail(request,"Ukuran impor melebihi batas 750 KB.",413,"payload_too_large");
  let payload;
  try{payload=JSON.parse(raw);}catch{return fail(request,"Format JSON impor tidak valid.");}
  if(!isObject(payload))return fail(request,"Body impor harus berupa object JSON.");
  const parsed=parseImportPayload(payload);
  if(parsed.error)return fail(request,parsed.error);
  const data=parsed.data;
  const now=nowIso();
  const statements=[];
  const counts={sources:0,topics:0,documents:0,claims:0,quotes:0,metrics:0};
  const createdIds={sources:[],topics:[],documents:[],claims:[],quotes:[],metrics:[]};

  for(const source of data.sources){
    const id=cleanText(source.source_id,100)||makeId("KBS-");
    createdIds.sources.push(id);
    statements.push(insert(
      "INSERT INTO kb_sources (source_id,canonical_url,title,publisher,source_type,publisher_domain,author,language,published_at,event_date,discovered_at,last_checked_at,access_status,rights_status,allowed_usage_json,content_fingerprint,notes,is_example,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)",
      [id,source.canonical_url,cleanText(source.title,500),cleanText(source.publisher,250),source.source_type,
       cleanText(source.publisher_domain,253),optionalText(source.author,250),cleanText(source.language||"id",12),
       source.published_at||null,source.event_date||null,source.discovered_at||now,source.last_checked_at||now,
       source.access_status||"public",RIGHTS.has(source.rights_status)?source.rights_status:"unknown",
       toJson(source.allowed_usage,["metadata","internal_review"]),optionalText(source.content_fingerprint,128),
       optionalText(source.notes,2000),now,now]
    ));
    counts.sources++;
  }

  for(const topic of data.topics){
    const id=cleanText(topic.topic_id,100)||makeId("KBT-");
    createdIds.topics.push(id);
    statements.push(insert(
      "INSERT INTO kb_topics (topic_id,slug,label,description,domain,parent_slug,is_example,created_at,updated_at) VALUES (?,?,?,?,?,?,0,?,?)",
      [id,cleanText(topic.slug,120),cleanText(topic.label,120),cleanText(topic.description,1000),topic.domain,optionalText(topic.parent_slug,120),now,now]
    ));
    counts.topics++;
  }

  for(const document of data.documents){
    const id=cleanText(document.document_id,100)||makeId("KBD-");
    createdIds.documents.push(id);
    const sourceIds=[...new Set([document.canonical_source_id,...(Array.isArray(document.source_ids)?document.source_ids:[])].filter(Boolean))];
    const curated=typeof document.curated_content==="string"?document.curated_content:"";
    statements.push(insert(
      "INSERT INTO kb_documents (document_id,title,document_type,primary_domain,language,summary,curated_content,canonical_source_id,published_at,event_date_json,collected_at,last_checked_at,next_check_at,verification_status,publication_status,content_rights,version,notes,is_example,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'needs_review','draft',?,?,?, ?,?,?)",
      [id,cleanText(document.title,500),document.document_type,document.primary_domain,
       cleanText(document.language||"id",12),cleanText(document.summary,3000),curated,
       document.canonical_source_id,document.published_at||null,toJson(document.event_date,null),
       document.collected_at||now,document.last_checked_at||now,document.next_check_at||null,
       document.content_rights||"metadata_and_summary_only",Math.max(1,Number.parseInt(document.version||1,10)||1),
       optionalText(document.notes,2000),document.is_example?1:0,now,now]
    ));
    for(const sourceId of sourceIds){
      statements.push(insert(
        "INSERT INTO kb_document_sources (document_id,source_id,relation) VALUES (?,?,?)",
        [id,sourceId,sourceId===document.canonical_source_id?"canonical":"supporting"]
      ));
    }
    for(const slug of Array.isArray(document.topics)?document.topics:[]){
      statements.push(insert(
        "INSERT INTO kb_document_topics (document_id,topic_id) VALUES (?,(SELECT topic_id FROM kb_topics WHERE slug=?))",
        [id,cleanText(slug,120)]
      ));
    }
    for(const entity of Array.isArray(document.related_entities)?document.related_entities:[]){
      if(!isObject(entity)||!cleanText(entity.entity_type,40)||!cleanText(entity.entity_id,120)||!cleanText(entity.display_name,250)||!cleanText(entity.relation,120))continue;
      statements.push(insert(
        "INSERT INTO kb_entity_links (document_id,entity_type,entity_id,display_name,relation) VALUES (?,?,?,?,?)",
        [id,entity.entity_type,cleanText(entity.entity_id,120),cleanText(entity.display_name,250),cleanText(entity.relation,120)]
      ));
    }
    statements.push(insert(
      "INSERT INTO kb_audit_log (audit_id,actor,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,?,?,?,?)",
      [makeId("KBA-"),"admin-import","create_draft","document",id,JSON.stringify({verification_status:"needs_review",publication_status:"draft"}),now]
    ));
    counts.documents++;
  }

  for(const claim of data.claims){
    const id=cleanText(claim.claim_id,100)||makeId("KBC-");
    createdIds.claims.push(id);
    statements.push(insert(
      "INSERT INTO kb_claims (claim_id,document_id,claim_type,claim_text,status,extracted_at,is_example,created_at,updated_at) VALUES (?,?,?,?,'needs_review',?,?,?,?)",
      [id,claim.document_id,claim.claim_type,cleanText(claim.claim_text,2000),claim.extracted_at||now,claim.is_example?1:0,now,now]
    ));
    for(const evidence of claim.evidence){
      statements.push(insert(
        "INSERT INTO kb_claim_sources (claim_id,source_id,locator,evidence_note) VALUES (?,?,?,?)",
        [id,evidence.source_id,optionalText(evidence.locator,500),cleanText(evidence.evidence_note,1000)]
      ));
    }
    counts.claims++;
  }

  for(const quote of data.quotes){
    const id=cleanText(quote.quote_id,100)||makeId("KBQ-");
    createdIds.quotes.push(id);
    statements.push(insert(
      "INSERT INTO kb_quotes (quote_id,document_id,source_id,speaker_name,speaker_role,quote_text,original_language,translation,context,quote_type,quoted_at,rights_status,verification_status,is_example,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'needs_review',0,?,?)",
      [id,quote.document_id,quote.source_id,cleanText(quote.speaker_name,250),optionalText(quote.speaker_role,250),
       cleanText(quote.quote_text,500),cleanText(quote.original_language||"id",12),optionalText(quote.translation,500),
       cleanText(quote.context,1500),quote.quote_type||"other",quote.quoted_at||null,
       RIGHTS.has(quote.rights_status)?quote.rights_status:"unknown",now,now]
    ));
    counts.quotes++;
  }

  for(const metric of data.metrics){
    const id=cleanText(metric.metric_id,100)||makeId("KBM-");
    createdIds.metrics.push(id);
    statements.push(insert(
      "INSERT INTO kb_metrics (metric_id,entity_type,entity_id,entity_label,metric_name,value,unit,platform,period_start,period_end,measured_at,source_id,methodology,comparability_note,verification_status,is_example,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'needs_review',0,?,?)",
      [id,metric.entity_type||"other",optionalText(metric.entity_id,120),cleanText(metric.entity_label,250),
       cleanText(metric.metric_name,120),Number(metric.value),cleanText(metric.unit,80),cleanText(metric.platform,120),
       metric.period_start||null,metric.period_end||null,metric.measured_at||now,metric.source_id,
       cleanText(metric.methodology,1500),optionalText(metric.comparability_note,1000),now,now]
    ));
    counts.metrics++;
  }

  statements.push(insert(
    "INSERT INTO kb_audit_log (audit_id,actor,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,?,?,?,?)",
    [makeId("KBA-"),"admin-import","import_batch","batch",makeId("KBB-"),JSON.stringify(counts),now]
  ));
  if(statements.length>MAX_BATCH_STATEMENTS){
    return fail(request,"Batch menghasilkan terlalu banyak operasi database ("+statements.length+"). Kurangi jumlah item per impor.",413,"batch_too_large");
  }
  try{
    await env.KB_DB.batch(statements.map(item=>prepared(env.KB_DB,item)));
    return response(request,{
      ok:true,
      message:"Impor diterima. Seluruh dokumen dan klaim dimasukkan sebagai draft/perlu ditinjau.",
      counts,
      created_ids:createdIds,
      statements:statements.length,
      publication_status:"draft",
      verification_status:"needs_review"
    },201);
  }catch(error){
    return fail(request,"Impor dibatalkan seluruhnya. Periksa ID duplikat, referensi sumber/dokumen/topik, dan format data. Tidak ada sebagian batch yang disimpan.",409,"import_conflict");
  }
}

async function adminDocumentList(request,env,url){
  const status=cleanText(url.searchParams.get("status"),20);
  const allowed=new Set(["draft","published","archived"]);
  const q=cleanText(url.searchParams.get("q"),120);
  const domain=cleanText(url.searchParams.get("domain"),80);
  const verification=cleanText(url.searchParams.get("verification"),30);
  const limit=Math.min(100,Math.max(1,Number.parseInt(url.searchParams.get("limit")||"50",10)||50));
  const offset=Math.max(0,Number.parseInt(url.searchParams.get("offset")||"0",10)||0);
  const where=[];
  const values=[];
  if(allowed.has(status)){where.push("d.publication_status=?");values.push(status);}
  if(VERIFICATION.has(verification)){where.push("d.verification_status=?");values.push(verification);}
  if(DOMAINS.has(domain)){where.push("d.primary_domain=?");values.push(domain);}
  if(q){
    where.push("(d.title LIKE ? OR d.summary LIKE ? OR d.curated_content LIKE ? OR d.document_id LIKE ?)");
    const needle="%"+q+"%";
    values.push(needle,needle,needle,needle);
  }
  try{
    const from=" FROM kb_documents d JOIN kb_sources s ON s.source_id=d.canonical_source_id";
    const whereSql=where.length?" WHERE "+where.join(" AND "):"";
    const count=await env.KB_DB.prepare("SELECT COUNT(*) AS total"+from+whereSql).bind(...values).first();
    const rows=await env.KB_DB.prepare(
      "SELECT d.*,s.title AS source_title,s.canonical_url AS source_url,s.publisher AS source_publisher"+
      from+whereSql+" ORDER BY d.updated_at DESC,d.document_id ASC LIMIT ? OFFSET ?"
    ).bind(...values,limit,offset).all();
    return response(request,{
      ok:true,count:(rows.results||[]).length,total:Number(count?.total||0),
      limit,offset,results:rows.results||[]
    });
  }catch(error){
    return fail(request,"Knowledge Base belum siap. Pastikan migrasi D1 sudah diterapkan.",503,"knowledge_database_not_ready");
  }
}

async function updateDraftDocument(request,env,documentId){
  let body;
  try{body=await request.json();}catch{return fail(request,"Body JSON tidak valid.");}
  if(!isObject(body))return fail(request,"Body harus berupa object JSON.");
  let current;
  try{current=await env.KB_DB.prepare("SELECT * FROM kb_documents WHERE document_id=?").bind(documentId).first();}
  catch{return fail(request,"Knowledge Base belum siap.",503,"knowledge_database_not_ready");}
  if(!current)return fail(request,"Dokumen tidak ditemukan.",404,"not_found");
  if(current.is_example===1)return fail(request,"Dokumen contoh tidak dapat diedit di database produksi.",409,"example_record");
  if(current.publication_status!=="draft")return fail(request,"Hanya dokumen berstatus draft yang dapat diedit. Tarik dokumen dari publikasi melalui proses review terlebih dahulu.",409,"document_not_draft");

  const fields=[];
  const values=[];
  const add=(column,value)=>{fields.push(column+"=?");values.push(value);};
  if(Object.prototype.hasOwnProperty.call(body,"title")){
    const value=cleanText(body.title,500);
    if(!value)return fail(request,"title tidak boleh kosong.");
    add("title",value);
  }
  if(Object.prototype.hasOwnProperty.call(body,"document_type")){
    if(!DOCUMENT_TYPES.has(body.document_type))return fail(request,"document_type tidak dikenal.");
    add("document_type",body.document_type);
  }
  if(Object.prototype.hasOwnProperty.call(body,"primary_domain")){
    if(!DOMAINS.has(body.primary_domain))return fail(request,"primary_domain tidak dikenal.");
    add("primary_domain",body.primary_domain);
  }
  if(Object.prototype.hasOwnProperty.call(body,"language")){
    const value=cleanText(body.language,12);
    if(!/^[a-z]{2}(-[A-Z]{2})?$/.test(value))return fail(request,"language harus berupa kode bahasa seperti id atau en.");
    add("language",value);
  }
  if(Object.prototype.hasOwnProperty.call(body,"summary")){
    const value=cleanText(body.summary,3000);
    if(!value)return fail(request,"summary tidak boleh kosong.");
    add("summary",value);
  }
  if(Object.prototype.hasOwnProperty.call(body,"curated_content")){
    if(typeof body.curated_content!=="string"||body.curated_content.length>50000)return fail(request,"curated_content harus berupa teks maksimal 50.000 karakter.");
    add("curated_content",body.curated_content);
  }
  if(Object.prototype.hasOwnProperty.call(body,"event_date")){
    if(body.event_date!==null&&!isObject(body.event_date))return fail(request,"event_date harus berupa object tanggal atau null.");
    add("event_date_json",JSON.stringify(body.event_date));
  }
  if(Object.prototype.hasOwnProperty.call(body,"notes"))add("notes",optionalText(body.notes,2000));
  if(!fields.length)return fail(request,"Tidak ada field dokumen yang dapat diperbarui.");
  const now=nowIso();
  fields.push("updated_at=?","version=version+1");
  values.push(now,documentId);
  try{
    const statements=[
      env.KB_DB.prepare("UPDATE kb_documents SET "+fields.join(",")+" WHERE document_id=? AND publication_status='draft'").bind(...values)
    ];
    if(Object.prototype.hasOwnProperty.call(body,"primary_domain")){
      statements.push(
        env.KB_DB.prepare("UPDATE kb_topics SET domain=?,updated_at=? WHERE topic_id IN (SELECT topic_id FROM kb_document_topics WHERE document_id=?)")
          .bind(body.primary_domain,now,documentId)
      );
    }
    statements.push(
      env.KB_DB.prepare("INSERT INTO kb_audit_log (audit_id,actor,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(makeId("KBA-"),"admin","update_draft","document",documentId,JSON.stringify({updated_fields:fields.map(x=>x.split("=")[0])}),now)
    );
    await env.KB_DB.batch(statements);
    return response(request,{ok:true,document_id:documentId,updated_fields:fields.map(x=>x.split("=")[0]),version:Number(current.version||1)+1,updated_at:now});
  }catch{
    return fail(request,"Perubahan draft gagal disimpan.",409,"update_failed");
  }
}

async function reviewDocument(request,env,documentId){
  let body;
  try{body=await request.json();}catch{return fail(request,"Body JSON tidak valid.");}
  const action=cleanText(body.action,30);
  const reviewer=cleanText(body.reviewer,120);
  const reason=cleanText(body.reason,1000);
  if(!reviewer||!reason)return fail(request,"Nama reviewer dan alasan keputusan wajib diisi.");
  let doc;
  try{doc=await env.KB_DB.prepare("SELECT * FROM kb_documents WHERE document_id=?").bind(documentId).first();}
  catch{return fail(request,"Knowledge Base belum siap.",503,"knowledge_database_not_ready");}
  if(!doc)return fail(request,"Dokumen tidak ditemukan.",404,"not_found");
  if(doc.is_example===1)return fail(request,"Dokumen contoh tidak dapat diverifikasi atau dipublikasikan.",409,"example_record");
  let verification=doc.verification_status;
  let publication=doc.publication_status;
  if(action==="verify"){
    if(!doc.canonical_source_id)return fail(request,"Dokumen belum memiliki sumber kanonis.");
    verification="verified";
  }else if(action==="publish"){
    if(verification!=="verified")return fail(request,"Dokumen harus diverifikasi sebelum dipublikasikan.",409,"not_verified");
    publication="published";
  }else if(action==="archive"){
    publication="archived";
  }else if(action==="send_back"){
    verification="needs_review";
    publication="draft";
  }else if(action==="reject"){
    verification="rejected";
    publication="draft";
  }else if(action==="dispute"){
    verification="disputed";
    publication="draft";
  }else{
    return fail(request,"Action harus verify, publish, archive, send_back, reject, atau dispute.");
  }
  const now=nowIso();
  const reviewId=makeId("KBR-");
  const auditId=makeId("KBA-");
  try{
    await env.KB_DB.batch([
      env.KB_DB.prepare("UPDATE kb_documents SET verification_status=?,publication_status=?,updated_at=?,version=version+1 WHERE document_id=?")
        .bind(verification,publication,now,documentId),
      env.KB_DB.prepare("INSERT INTO kb_review_actions (review_id,target_type,target_id,action,reviewer,reason,reviewed_at) VALUES (?,?,?,?,?,?,?)")
        .bind(reviewId,"document",documentId,action,reviewer,reason,now),
      env.KB_DB.prepare("INSERT INTO kb_audit_log (audit_id,actor,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(auditId,reviewer,action,"document",documentId,JSON.stringify({reason,verification_status:verification,publication_status:publication}),now)
    ]);
    return response(request,{ok:true,document_id:documentId,verification_status:verification,publication_status:publication,reviewer,reviewed_at:now});
  }catch(error){
    return fail(request,"Keputusan review gagal disimpan.",409,"review_failed");
  }
}

async function reviewClaim(request,env,claimId){
  let body;
  try{body=await request.json();}catch{return fail(request,"Body JSON tidak valid.");}
  const action=cleanText(body.action,30);
  const reviewer=cleanText(body.reviewer,120);
  const reason=cleanText(body.reason,1000);
  if(!reviewer||!reason)return fail(request,"Nama reviewer dan alasan keputusan wajib diisi.");
  let claim;
  try{
    claim=await env.KB_DB.prepare(
      "SELECT c.*,COUNT(cs.source_id) AS evidence_count FROM kb_claims c LEFT JOIN kb_claim_sources cs ON cs.claim_id=c.claim_id WHERE c.claim_id=? GROUP BY c.claim_id"
    ).bind(claimId).first();
  }catch{return fail(request,"Knowledge Base belum siap.",503,"knowledge_database_not_ready");}
  if(!claim)return fail(request,"Klaim tidak ditemukan.",404,"not_found");
  if(claim.is_example===1)return fail(request,"Klaim contoh tidak dapat diverifikasi.",409,"example_record");
  let status=claim.status;
  if(action==="verify"){
    if(Number(claim.evidence_count)<1)return fail(request,"Klaim harus memiliki minimal satu sumber bukti.");
    status="verified";
  }else if(action==="dispute")status="disputed";
  else if(action==="reject")status="rejected";
  else if(action==="send_back")status="needs_review";
  else return fail(request,"Action harus verify, dispute, reject, atau send_back.");
  const now=nowIso();
  try{
    await env.KB_DB.batch([
      env.KB_DB.prepare("UPDATE kb_claims SET status=?,updated_at=? WHERE claim_id=?").bind(status,now,claimId),
      env.KB_DB.prepare("INSERT INTO kb_review_actions (review_id,target_type,target_id,action,reviewer,reason,reviewed_at) VALUES (?,?,?,?,?,?,?)")
        .bind(makeId("KBR-"),"claim",claimId,action,reviewer,reason,now),
      env.KB_DB.prepare("INSERT INTO kb_audit_log (audit_id,actor,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(makeId("KBA-"),reviewer,action,"claim",claimId,JSON.stringify({reason,status}),now)
    ]);
    return response(request,{ok:true,claim_id:claimId,status,reviewer,reviewed_at:now});
  }catch{return fail(request,"Keputusan review klaim gagal disimpan.",409,"review_failed");}
}

export async function handleKnowledgeRequest(request,env,url){
  const path=url.pathname;
  const isAdmin=path.startsWith("/api/v1/admin/knowledge");
  const isPublic=path==="/api/v1/knowledge"||path.startsWith("/api/v1/knowledge/");
  if(!isAdmin&&!isPublic)return null;

  if(isAdmin){
    const auth=requireAdmin(request,env);
    if(auth.response)return auth.response;
    if(path==="/api/v1/admin/knowledge/import"&&request.method==="POST")return importBatch(request,env);
    if(path==="/api/v1/admin/knowledge/documents"&&request.method==="GET")return adminDocumentList(request,env,url);
    const docEdit=path.match(/^\/api\/v1\/admin\/knowledge\/documents\/([^/]+)$/);
    if(docEdit&&request.method==="PATCH")return updateDraftDocument(request,env,decodeURIComponent(docEdit[1]));
    const docReview=path.match(/^\/api\/v1\/admin\/knowledge\/documents\/([^/]+)\/review$/);
    if(docReview&&request.method==="POST")return reviewDocument(request,env,decodeURIComponent(docReview[1]));
    const claimReview=path.match(/^\/api\/v1\/admin\/knowledge\/claims\/([^/]+)\/review$/);
    if(claimReview&&request.method==="POST")return reviewClaim(request,env,decodeURIComponent(claimReview[1]));
    return fail(request,"Endpoint atau metode admin Knowledge Base tidak tersedia.",404,"not_found");
  }

  if(request.method!=="GET")return fail(request,"Endpoint Knowledge Base publik hanya menerima GET.",405,"method_not_allowed");
  if(!env.KB_DB)return fail(request,"Database Knowledge Base belum dikonfigurasi.",503,"knowledge_database_not_configured");
  if(path==="/api/v1/knowledge")return publicList(request,env,url);
  const detail=path.match(/^\/api\/v1\/knowledge\/([^/]+)$/);
  if(detail)return publicDetail(request,env,decodeURIComponent(detail[1]));
  return fail(request,"Endpoint tidak ditemukan.",404,"not_found");
}
