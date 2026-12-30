import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROOT=process.cwd();
const COLLECTIONS=["sources","documents","claims","quotes","metrics","topics"];
const SCHEMA_FILES={sources:"source.schema.json",documents:"document.schema.json",claims:"claim.schema.json",quotes:"quote.schema.json",metrics:"metric.schema.json",topics:"topic.schema.json"};

function loadSchemas(){
  return Object.fromEntries(COLLECTIONS.map(name=>[
    name,JSON.parse(fs.readFileSync(path.join(ROOT,"knowledge","schemas",SCHEMA_FILES[name]),"utf8"))
  ]));
}
const DEFAULT_SCHEMAS=loadSchemas();
function actualType(value){
  if(value===null)return "null";
  if(Array.isArray(value))return "array";
  if(Number.isInteger(value))return "integer";
  if(typeof value==="number")return "number";
  return typeof value;
}
function typeMatches(value,expected){
  const allowed=Array.isArray(expected)?expected:[expected];
  const actual=actualType(value);
  return allowed.includes(actual)||(actual==="integer"&&allowed.includes("number"));
}
function equal(a,b){return JSON.stringify(a)===JSON.stringify(b);}
function validFormat(value,format){
  if(typeof value!=="string")return false;
  if(format==="uri"){
    try{const u=new URL(value);return Boolean(u.protocol&&u.hostname);}catch{return false;}
  }
  if(format==="date")return /^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value));
  if(format==="date-time")return /^\d{4}-\d{2}-\d{2}T/.test(value)&&!Number.isNaN(Date.parse(value));
  return true;
}

export function validateRecord(value,schema,basePath="$"){
  const errors=[];
  const add=(p,m)=>errors.push(p+": "+m);
  if(!schema||typeof schema!=="object")return [basePath+": schema tidak valid"];
  if(schema.type&&!typeMatches(value,schema.type)){
    add(basePath,"tipe harus "+(Array.isArray(schema.type)?schema.type.join(" atau "):schema.type)+", menerima "+actualType(value));
    return errors;
  }
  if(schema.const!==undefined&&!equal(value,schema.const))add(basePath,"nilai tidak sesuai const");
  if(schema.enum&&!schema.enum.some(item=>equal(item,value)))add(basePath,"nilai harus salah satu dari: "+schema.enum.join(", "));
  if(typeof value==="string"){
    if(schema.minLength!==undefined&&value.length<schema.minLength)add(basePath,"minimal "+schema.minLength+" karakter");
    if(schema.maxLength!==undefined&&value.length>schema.maxLength)add(basePath,"maksimal "+schema.maxLength+" karakter");
    if(schema.pattern&&!new RegExp(schema.pattern).test(value))add(basePath,"format teks tidak cocok dengan pola "+schema.pattern);
    if(schema.format&&!validFormat(value,schema.format))add(basePath,"format "+schema.format+" tidak valid");
  }
  if(typeof value==="number"){
    if(schema.minimum!==undefined&&value<schema.minimum)add(basePath,"nilai minimum "+schema.minimum);
    if(schema.maximum!==undefined&&value>schema.maximum)add(basePath,"nilai maksimum "+schema.maximum);
  }
  if(Array.isArray(value)){
    if(schema.minItems!==undefined&&value.length<schema.minItems)add(basePath,"minimal "+schema.minItems+" item");
    if(schema.maxItems!==undefined&&value.length>schema.maxItems)add(basePath,"maksimal "+schema.maxItems+" item");
    if(schema.uniqueItems){
      const seen=new Set();
      value.forEach((item,index)=>{
        const key=JSON.stringify(item);
        if(seen.has(key))add(basePath+"["+index+"]","item duplikat tidak diperbolehkan");
        seen.add(key);
      });
    }
    if(schema.items)value.forEach((item,index)=>errors.push(...validateRecord(item,schema.items,basePath+"["+index+"]")));
  }
  if(value&&typeof value==="object"&&!Array.isArray(value)){
    for(const key of schema.required||[]){
      if(!Object.prototype.hasOwnProperty.call(value,key))add(basePath,"field wajib '"+key+"' belum ada");
    }
    for(const [key,child] of Object.entries(schema.properties||{})){
      if(Object.prototype.hasOwnProperty.call(value,key))errors.push(...validateRecord(value[key],child,basePath+"."+key));
    }
    if(schema.additionalProperties===false){
      for(const key of Object.keys(value)){
        if(!Object.prototype.hasOwnProperty.call(schema.properties||{},key))add(basePath+"."+key,"field tidak dikenal");
      }
    }
  }
  return errors;
}
function addUniqueIdErrors(items,idField,label,errors){
  const seen=new Set();
  for(const item of items){
    const id=item&&item[idField];
    if(!id)continue;
    if(seen.has(id))errors.push(label+": ID duplikat '"+id+"'");
    seen.add(id);
  }
}
function referenceExists(set,id,label,pathName,errors){
  if(id&&!set.has(id))errors.push(pathName+": "+label+" '"+id+"' tidak ditemukan");
}

export function isDocumentPublic(document){
  return Boolean(document&&document.is_example!==true&&document.verification_status==="verified"&&document.publication_status==="published");
}
export function isClaimPublic(document,claim){
  return Boolean(isDocumentPublic(document)&&claim&&claim.is_example!==true&&claim.status==="verified");
}

export function validateDataset(dataset,schemas=DEFAULT_SCHEMAS){
  const errors=[];
  if(!dataset||typeof dataset!=="object"||Array.isArray(dataset))return ["$: dataset harus berupa object JSON"];
  for(const collection of COLLECTIONS){
    if(!Array.isArray(dataset[collection])){
      errors.push("$."+collection+": collection wajib berupa array");
      continue;
    }
    if(!schemas[collection]){
      errors.push("$."+collection+": schema tidak tersedia");
      continue;
    }
    dataset[collection].forEach((record,index)=>{
      errors.push(...validateRecord(record,schemas[collection],"$."+collection+"["+index+"]"));
    });
  }
  if(errors.length)return errors;

  const sources=new Set(dataset.sources.map(x=>x.source_id));
  const documents=new Map(dataset.documents.map(x=>[x.document_id,x]));
  const documentIds=new Set(documents.keys());
  const topicSlugs=new Set(dataset.topics.map(x=>x.slug));

  addUniqueIdErrors(dataset.sources,"source_id","sources",errors);
  addUniqueIdErrors(dataset.documents,"document_id","documents",errors);
  addUniqueIdErrors(dataset.claims,"claim_id","claims",errors);
  addUniqueIdErrors(dataset.quotes,"quote_id","quotes",errors);
  addUniqueIdErrors(dataset.metrics,"metric_id","metrics",errors);
  addUniqueIdErrors(dataset.topics,"topic_id","topics",errors);
  addUniqueIdErrors(dataset.topics,"slug","topics.slug",errors);

  dataset.documents.forEach((doc,index)=>{
    const p="$.documents["+index+"]";
    referenceExists(sources,doc.canonical_source_id,"canonical source",p+".canonical_source_id",errors);
    doc.source_ids.forEach((id,j)=>referenceExists(sources,id,"source",p+".source_ids["+j+"]",errors));
    doc.topics.forEach((slug,j)=>referenceExists(topicSlugs,slug,"topic",p+".topics["+j+"]",errors));
    if(doc.publication_status==="published"&&doc.verification_status!=="verified")errors.push(p+": dokumen tidak boleh published sebelum verification_status=verified");
    if(doc.is_example&&doc.publication_status==="published")errors.push(p+": record contoh tidak boleh dipublikasikan");
  });
  dataset.claims.forEach((claim,index)=>{
    const p="$.claims["+index+"]";
    referenceExists(documentIds,claim.document_id,"document",p+".document_id",errors);
    claim.evidence.forEach((evidence,j)=>referenceExists(sources,evidence.source_id,"evidence source",p+".evidence["+j+"].source_id",errors));
    if(claim.status==="verified"&&claim.evidence.length===0)errors.push(p+": klaim verified wajib memiliki bukti");
    if(claim.is_example&&claim.status==="verified")errors.push(p+": klaim contoh tidak boleh diverifikasi sebagai fakta");
  });
  dataset.quotes.forEach((quote,index)=>{
    const p="$.quotes["+index+"]";
    referenceExists(documentIds,quote.document_id,"document",p+".document_id",errors);
    referenceExists(sources,quote.source_id,"source",p+".source_id",errors);
    if(quote.is_example&&quote.verification_status==="verified")errors.push(p+": kutipan contoh tidak boleh diverifikasi");
  });
  dataset.metrics.forEach((metric,index)=>{
    const p="$.metrics["+index+"]";
    referenceExists(sources,metric.source_id,"source",p+".source_id",errors);
    if(metric.is_example&&metric.verification_status==="verified")errors.push(p+": metrik contoh tidak boleh diverifikasi");
    if(metric.period_start&&metric.period_end&&metric.period_start>metric.period_end)errors.push(p+": period_start tidak boleh setelah period_end");
  });
  dataset.topics.forEach((topic,index)=>{
    const p="$.topics["+index+"]";
    if(topic.parent_slug)referenceExists(topicSlugs,topic.parent_slug,"parent topic",p+".parent_slug",errors);
    if(topic.parent_slug===topic.slug)errors.push(p+": topik tidak boleh menjadi parent dirinya sendiri");
  });
  return errors;
}

export function validateCollectionRecord(collection,record,schemas=DEFAULT_SCHEMAS){
  if(!COLLECTIONS.includes(collection))return ["collection tidak dikenal: "+collection];
  return validateRecord(record,schemas[collection],"$."+collection);
}

function run(){
  const file=process.argv[2]?path.resolve(process.argv[2]):path.join(ROOT,"knowledge","examples","seed-data.json");
  let dataset;
  try{dataset=JSON.parse(fs.readFileSync(file,"utf8"));}
  catch(error){console.error("Gagal membaca JSON "+file+": "+error.message);process.exitCode=1;return;}
  const errors=validateDataset(dataset);
  if(errors.length){
    console.error("Knowledge Base validation gagal ("+errors.length+" masalah):");
    for(const error of errors)console.error("- "+error);
    process.exitCode=1;
    return;
  }
  const counts=COLLECTIONS.map(name=>name+"="+dataset[name].length).join(", ");
  console.log("Knowledge Base validation OK: "+counts);
  console.log("Catatan: validator memeriksa struktur dan relasi; bukan kebenaran faktual sumber.");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)run();
