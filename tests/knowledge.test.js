import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {validateDataset,validateCollectionRecord,isDocumentPublic,isClaimPublic} from "../scripts/knowledge/validate.mjs";

const seed=JSON.parse(fs.readFileSync(new URL("../knowledge/examples/seed-data.json",import.meta.url),"utf8"));
const clone=value=>JSON.parse(JSON.stringify(value));

test("Phase 0 seed dataset passes schema and relationship checks",()=>{
  assert.deepEqual(validateDataset(seed),[]);
  assert.equal(seed.documents.length,18);
  assert.equal(seed.topics.length,14);
  assert.equal(new Set(seed.documents.map(x=>x.primary_domain)).size,14);
});
test("all controlled document types are represented in examples",()=>{
  const found=new Set(seed.documents.map(x=>x.document_type));
  assert.equal(found.size,18);
  for(const type of ["historical_article","timeline_entry","news_article","industry_report","academic_research","interview","quote","opinion","issue_brief","case_study","technical_guide","event_announcement","award_result","popularity_snapshot","glossary_entry","oral_history","official_statement","other"])assert.ok(found.has(type),"missing "+type);
});
test("dummy examples can never be publicly retrieved",()=>{
  for(const document of seed.documents)assert.equal(isDocumentPublic(document),false);
  for(const claim of seed.claims){
    const document=seed.documents.find(x=>x.document_id===claim.document_id);
    assert.equal(isClaimPublic(document,claim),false);
  }
});
test("unverified documents cannot be published",()=>{
  const invalid=clone(seed);
  invalid.documents[0].publication_status="published";
  assert.ok(validateDataset(invalid).some(x=>x.includes("tidak boleh published")));
});
test("unknown source references are rejected",()=>{
  const invalid=clone(seed);
  invalid.documents[0].canonical_source_id="KBS-999999";
  assert.ok(validateDataset(invalid).some(x=>x.includes("canonical source 'KBS-999999' tidak ditemukan")));
});
test("duplicate permanent IDs are rejected",()=>{
  const invalid=clone(seed);
  invalid.sources[1].source_id=invalid.sources[0].source_id;
  assert.ok(validateDataset(invalid).some(x=>x.includes("ID duplikat")));
});
test("quote schema requires an attributed speaker and short text",()=>{
  const invalid=clone(seed.quotes[0]);
  invalid.speaker_name="";
  invalid.quote_text="x".repeat(501);
  const errors=validateCollectionRecord("quotes",invalid);
  assert.ok(errors.some(x=>x.includes("speaker_name")));
  assert.ok(errors.some(x=>x.includes("quote_text")));
});
test("metric schema rejects an invalid measurement date",()=>{
  const invalid=clone(seed.metrics[0]);
  invalid.measured_at="not-a-date";
  const errors=validateCollectionRecord("metrics",invalid);
  assert.ok(errors.some(x=>x.includes("date-time")));
});
test("metric references must point to an existing source",()=>{
  const invalid=clone(seed);
  invalid.metrics[0].source_id="KBS-999999";
  assert.ok(validateDataset(invalid).some(x=>x.includes("source 'KBS-999999' tidak ditemukan")));
});
test("only verified published non-example claims can be exposed",()=>{
  const document={...seed.documents[0],is_example:false,verification_status:"verified",publication_status:"published"};
  const claim={...seed.claims[0],is_example:false,status:"verified"};
  assert.equal(isDocumentPublic(document),true);
  assert.equal(isClaimPublic(document,claim),true);
  assert.equal(isClaimPublic(document,{...claim,status:"needs_review"}),false);
  assert.equal(isClaimPublic({...document,publication_status:"draft"},claim),false);
});
