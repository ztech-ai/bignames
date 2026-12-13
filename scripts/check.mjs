import { readFile, readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import { timelineOrder, yearOf, safeUrl, lifeStatus, birthYearValues } from './utils.mjs';
import { sourceStrings, validateTranslation, validateIntermediary, validateUI, validateUISource } from './i18n-core.mjs';
import { validateInfluence } from './influence.mjs';
import { createHash } from 'node:crypto';
import { hasPortrait, validateImageMetadata } from './image-core.mjs';
import { legacyExpectedBlobs } from './legacy-refresh.mjs';
import { completedBatchCutoffs, assertProfileCutoff } from './editorial-cutoff.mjs';
import { loadCollection, DEFAULT_COLLECTION } from './collections.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const readJson = async name => JSON.parse(await readFile(path.join(root,name),'utf8'));
const taxonomy = await readJson('data/taxonomy.json');
const localeConfig = await readJson('data/i18n/locales.json');
const enabledLocales=localeConfig.locales.filter(l=>l.enabled);
const sourceLocale=localeConfig.source??localeConfig.default;
const candidates = await readJson('data/candidates.json');
const files = (await readdir(path.join(root,'data/people'))).filter(file=>file.endsWith('.json'));
const ids = new Set();
const people = [];
const portraitStatuses = new Map();
const datePattern = /^-?\d{4}(?:-\d{2}(?:-\d{2})?)?$/;
let events = 0;
let references = 0;
for(const file of files) {
  const p = await readJson(`data/people/${file}`);
  assert.match(p.id,/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.equal(file,`${p.id}.json`);
  assert(!ids.has(p.id),`Duplicate person ${p.id}`);
  ids.add(p.id);
  people.push(p);
  sourceStrings(p); // Translation keys require stable, unique IDs.
  validateInfluence(p.influence,p.id,{cutoff:new Date().toISOString().slice(0,10)});
  // Rating reasons use the same strict translation contract as biography prose.
  for(const key of ['name','enName','country','role','summary','coverageNote','verifiedAt']) assert.equal(typeof p[key],'string',`${p.id}: missing ${key}`);
  assert.match(p.verifiedAt,/^\d{4}-\d{2}-\d{2}$/);
  const earliestBirthYear=birthYearValues(p)[0]??Number.NEGATIVE_INFINITY;
  if(lifeStatus(p)==='deceased') { assert.match(p.death,datePattern); assert(yearOf(p.death)>=earliestBirthYear); }
  for(const group of ['domains','eras','regions']) {
    assert(Array.isArray(p[group])&&p[group].length>0,`${p.id}: empty ${group}`);
    assert.equal(new Set(p[group]).size,p[group].length,`${p.id}: duplicate ${group}`);
    for(const id of p[group]) assert(taxonomy[group].some(x=>x.id===id),`${p.id}: unknown ${group}/${id}`);
  }
  for(const key of ['tags','aliases','facts','sources','timeline','highlights']) assert(Array.isArray(p[key]),`${p.id}: ${key} is not an array`);
  assert(p.tags.length>0&&p.highlights.length>=2&&p.timeline.length>=6&&p.sources.length>=2,`${p.id}: incomplete profile`);
  const sourceIds = new Set(p.sources.map(s=>s.id));
  assert.equal(sourceIds.size,p.sources.length,`${p.id}: duplicate source IDs`);
  for(const s of p.sources) assert(safeUrl(s.url)&&s.title&&s.publisher,`${p.id}: invalid source ${s.id}`);
  for(const item of [...p.timeline,...p.highlights]) {
    assert(item.title&&item.text,`${p.id}: empty milestone`);
    assert(Array.isArray(item.sourceIds)&&item.sourceIds.length>0,`${p.id}: missing citation`);
    item.sourceIds.forEach(id=>assert(sourceIds.has(id),`${p.id}: unknown citation ${id}`));
  }
  p.timeline.forEach((t,i)=> {
    assert.match(t.date,datePattern);
    assert(yearOf(t.date)>=earliestBirthYear,`${p.id}: event before all possible birth years`);
    assert(!i||timelineOrder(p.timeline[i-1],t)<=0,`${p.id}: chronology not descending`);
  });
  const image = await readJson(`data/images/${p.id}.json`);
  validateImageMetadata(image,p.id);
  if(hasPortrait(image)) {
    const imageStat=await stat(path.join(root,'public',image.src));
    assert(imageStat.size>1000,`${p.id}: suspicious image size`);
    if(image.licenseText)assert((await stat(path.join(root,'public',image.licenseText))).size>100,`${p.id}: missing full bundled image license`);
    portraitStatuses.set(image.src,lifeStatus(p));
  }
  assert(candidates.some(c=>c.id===p.id),`${p.id}: absent from roster`);
  events+=p.timeline.length;
  references+=p.sources.length;
}
assert.equal(new Set(candidates.map(c=>c.id)).size,candidates.length,'Duplicate candidate');
try {
  const collection=await readJson('data/collections/contemporary-1000.json');
  const baseline=await readJson('data/research/baseline.json');
  const oldIds=new Set(baseline.profiles.map(p=>p.id));
  assert.equal(collection.targetCount,1000,'Unexpected collection target');
  assert.equal(collection.people.length,1000,'Contemporary selection must contain 1000 eligible people');
  assert.equal(new Set(collection.people.map(p=>p.id)).size,1000,'Duplicate contemporary candidate');
  const qids=collection.people.map(p=>p.wikidataId).filter(Boolean);
  assert.equal(new Set(qids).size,qids.length,'Duplicate Wikidata identities in contemporary collection');
  const editorialBatches=await Promise.all((await readdir(path.join(root,'data/collections'))).filter(f=>f.endsWith('.json')).map(f=>readJson(`data/collections/${f}`)));
  const profileCutoffs=completedBatchCutoffs(collection,editorialBatches);
  for(const p of collection.people) {
    validateInfluence(p.influence,p.id,{required:true,minimum:3,cutoff:collection.cutoffDate});
    assert(!oldIds.has(p.id),`${p.id}: existing published person mixed into new collection`);
    assert(candidates.some(c=>c.id===p.id),`${p.id}: collection member absent from roster`);
    for(const field of ['name','enName','inclusionReason','wikipediaTitle'])assert(typeof p[field]==='string'&&p[field].trim(),`${p.id}: incomplete collection metadata`);
    assert(taxonomy.domains.some(d=>d.id===p.domain),`${p.id}: unknown collection domain`);
    assert(p.regions.length&&p.regions.every(r=>taxonomy.regions.some(x=>x.id===r)),`${p.id}: unknown collection region`);
    const queue=await readJson(`data/research/queue/${p.id}.json`);
    assert.equal(queue.id,p.id);
    assert.equal(queue.publicationReady,false,'A research queue item must not claim editorial completion');
    if(ids.has(p.id)) {
      const person=people.find(x=>x.id===p.id);
      assert.equal(person.influence?.stars,p.influence.stars,`${p.id}: profile/collection rating drift`);
      assert.equal(person.influence?.scope,p.influence.scope,`${p.id}: profile/collection influence scope drift`);
      assert.equal(person.influence?.rationale,p.influence.rationale,`${p.id}: profile/collection rating reason drift`);
      assertProfileCutoff(person,profileCutoffs.get(p.id));
    }
  }
  let refresh=null;
  try{refresh=await readJson('data/research/legacy-refresh-2026.json');}catch(error){if(error.code!=='ENOENT')throw error;}
  const expectedLegacy=legacyExpectedBlobs(baseline,refresh);
  for(const item of baseline.profiles) {
    const bytes=await readFile(path.join(root,`data/people/${item.id}.json`));
    const hash=createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
    assert.equal(hash,expectedLegacy.get(item.id),`${item.id}: legacy profile differs from its approved revision`);
  }
  console.log(`PASS: 1000 new candidates, all impact ratings >=3/5; ${baseline.profiles.length} legacy dossiers ${refresh?'match the authorized career refresh':'match the original preserved baseline'}.`);
} catch(error) {
  // A checkout predating the expansion remains buildable; incomplete campaigns do not.
  if(error.code!=='ENOENT'||!error.path?.endsWith('data/collections/contemporary-1000.json'))throw error;
}
const baseUI=await readJson(`data/i18n/${sourceLocale}/ui.json`);
const activeSelection=await loadCollection(root,{optional:true});
if(activeSelection&&activeSelection.id!==DEFAULT_COLLECTION){
  const active=activeSelection.collection;
  assert.equal(active.targetCount,active.people.length,'Archive plan size differs from its target');
  const batches=await Promise.all((await readdir(path.join(root,'data/collections'))).filter(f=>f.endsWith('.json')).map(f=>readJson(`data/collections/${f}`)));
  const cutoffs=completedBatchCutoffs(active,batches);
  for(const candidate of active.people){
    assert(candidates.some(p=>p.id===candidate.id),`${candidate.id}: active member absent from roster`);
    validateInfluence(candidate.influence,candidate.id,{required:!candidate.legacyProfile,minimum:3,cutoff:active.assessmentCutoffDate??active.cutoffDate});
    const person=people.find(p=>p.id===candidate.id);if(!person)continue;
    assert.deepEqual(person.influence,candidate.influence,`${candidate.id}: active collection rating drift`);
    assert.equal(person.domains[0],candidate.domain,`${candidate.id}: active collection primary-domain drift`);
    assertProfileCutoff(person,cutoffs.get(person.id));
  }
  console.log(`PASS: ${active.people.length} active archive-plan members; original research dates and prior profile baselines preserved.`);
}
for(const locale of enabledLocales) {
  validateUI(baseUI,await readJson(`data/i18n/${locale.id}/ui.json`),locale.id);
  if(locale.id!==sourceLocale) {
    validateUISource(baseUI,await readJson(`data/i18n/${locale.id}/ui-source.json`),locale.id);
    for(const person of people){
      const translation=await readJson(`data/i18n/${locale.id}/people/${person.id}.json`);
      validateTranslation(person,translation,locale.id);
      if(translation.translationProvenance)validateIntermediary(translation,await readJson(`data/i18n/en/people/${person.id}.json`),locale.id,person.id);
    }
  }
}
for(const c of candidates) {
  assert(c.id&&c.name&&c.enName&&taxonomy.domains.some(d=>d.id===c.domain),'Invalid candidate');
  assert(taxonomy.batches.some(b=>b.id===c.batch),'Invalid batch');
  assert(c.batch!==1||ids.has(c.id),`First-batch candidate has no profile: ${c.id}`);
}
const out=path.join(root,'dist');
async function walk(dir) {
  return (await Promise.all((await readdir(dir,{withFileTypes:true})).map(d=>d.isDirectory()?walk(path.join(dir,d.name)):[path.join(dir,d.name)]))).flat();
}
const outputFiles=await walk(out);
const htmlFiles=outputFiles.filter(f=>f.endsWith('.html'));
const readHtml=new Map(await Promise.all(htmlFiles.map(async f=>[f,await readFile(f,'utf8')])));
const unescape = s=>s.replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>');
let links=0;
for(const [file,html] of readHtml) {
  const firstSegment=path.relative(out,file).split(path.sep)[0];
  const locale=enabledLocales.find(l=>l.id===firstSegment)??enabledLocales.find(l=>l.id===localeConfig.default);
  assert(html.includes(`lang="${locale.lang}"`)&&html.includes(`dir="${locale.dir}"`)&&html.includes('name="viewport"'),`${file}: missing language, direction or viewport`);
  assert.equal((html.match(/<h1(?:\s|>)/g)??[]).length,1,`${file}: expected exactly one h1`);
  assert(!/\b(?:undefined|NaN)\b/.test(html),`${file}: invalid data rendered`);
  const pageIds=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(pageIds).size,pageIds.length,`${file}: duplicate HTML id`);
  for(const match of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) {
    const raw=unescape(match[1]);
    if(/^(?:https?:|data:|mailto:)/.test(raw))continue;
    assert(!/^(?:javascript:|\/\/)/.test(raw),`${file}: unsafe href`);
    const url=new URL(raw,`https://local.test/${path.relative(out,file)}`);
    let pathname=decodeURIComponent(url.pathname);
    if(process.env.SITE_URL&&path.basename(file)==='404.html') {
      const basePath=new URL(process.env.SITE_URL.endsWith('/')?process.env.SITE_URL:`${process.env.SITE_URL}/`).pathname;
      if(pathname.startsWith(basePath))pathname=`/${pathname.slice(basePath.length)}`;
    }
    const target=path.join(out,pathname);
    assert((await stat(target)).isFile(),`${file}: missing target ${raw}`);
    if(url.hash&&target.endsWith('.html')) {
      const content=readHtml.get(target)??await readFile(target,'utf8');
      assert(content.includes(`id="${decodeURIComponent(url.hash.slice(1))}"`),`${file}: missing fragment ${raw}`);
    }
    links++;
  }
  // All pictures must have meaningful alt text; no runtime image CDN dependency.
  for(const match of html.matchAll(/<img\b[^>]*>/g)) {
    assert(/alt="[^"]+"/.test(match[0]),`${file}: image without alt`);
    assert(!/src="https?:/.test(match[0]),`${file}: external image dependency`);
    const src=/\ssrc="([^"]+)"/.exec(match[0])?.[1];
    const asset=src&&new URL(src,`https://local.test/${path.relative(out,file)}`).pathname.slice(1);
    if(portraitStatuses.has(asset)) {
      assert(match[0].includes(`data-life-status="${portraitStatuses.get(asset)}"`),`${file}: portrait status does not match death data`);
      assert(/class="[^"]*\bperson-portrait\b/.test(match[0]),`${file}: missing shared portrait style`);
    }
  }
}
assert.equal(htmlFiles.length,(ids.size+5)*enabledLocales.length,'Missing generated localized pages');
console.log(`PASS: ${ids.size} profiles, ${events} dated events, ${references} source records, ${candidates.length} candidates.`);
console.log(`PASS: ${htmlFiles.length} complete HTML pages, ${links} local links/assets/anchors, ${portraitStatuses.size} shared portrait licenses, ${ids.size-portraitStatuses.size} approved name placeholders, ${enabledLocales.length} languages.`);
