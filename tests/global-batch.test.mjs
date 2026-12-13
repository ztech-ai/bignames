import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,cp,readFile,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {sourceHash,sourceStrings} from '../scripts/i18n-core.mjs';

// Entirely fictional temporary inputs exercise the publication gate. They are
// never copied into the real archive; image bytes test binding, not decoding.
const domains=['technology','business','politics','culture','science','literature','arts','sports'];
const locales=['en','fr','ar','de','ja','es','ko'];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function fixture(t){
  const root=await mkdtemp(path.join(os.tmpdir(),'bignames-global-gate-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await cp(new URL('../scripts',import.meta.url),path.join(root,'scripts'),{recursive:true});
  const put=async(file,value)=>{const p=path.join(root,file);await mkdir(path.dirname(p),{recursive:true});await writeFile(p,Buffer.isBuffer(value)?value:JSON.stringify(value,null,2)+'\n');};
  const get=async file=>JSON.parse(await readFile(path.join(root,file),'utf8'));
  const previous=Buffer.from('{"id":"old-person","testOnly":true}\n');
  await put('data/people/old-person.json',previous);
  const batch={id:'test-global-batch',sourceCollection:'test-global-plan',allocation:'editorial-global-expansion',confirmedCount:8,cutoffDate:'2026-11-30',reviewedAt:'2026-12-12',translationReviewRequired:locales.slice(1),previousProfiles:[{id:'old-person',sha256:sha(previous)}],domains:Object.fromEntries(domains.map(d=>[d,1])),people:[]};
  const plan={id:'test-global-plan',kind:'archive-plan',targetCount:9,people:[{id:'old-person',legacyProfile:true}]};
  for(const domain of domains){
    const id=`test-${domain}`,influence={stars:4,scope:'field',rationale:'Fictional test rating only.',assessedAt:'2026-12-12',methodVersion:'1.0',reviewStatus:'provisional'};
    const person={id,name:`测试${domain}`,enName:`Test ${domain}`,role:'测试',country:'测试',summary:'测试摘要',coverageNote:'仅供临时测试',tags:['测试'],birth:'1980',death:null,verifiedAt:'2026-12-12',domains:[domain],influence,facts:[{id:'f1',label:'测试一',value:'一'},{id:'f2',label:'测试二',value:'二'}],highlights:[{id:'h1',title:'测试一',text:'一'},{id:'h2',title:'测试二',text:'二'}],timeline:Array.from({length:8},(_,n)=>({id:`t${n}`,date:`${2020-n}`,title:'测试',text:'测试',sourceIds:['s1']})),sources:[1,2,3].map(n=>({id:`s${n}`,title:'Test source',url:`https://example.test/${n}`}))};
    await put(`data/people/${id}.json`,person);
    const source=sourceStrings(person),english={sourceHash:sourceHash(person),strings:Object.fromEntries(Object.keys(source).map(key=>[key,`Test English ${key}`]))};
    await put(`data/i18n/en/people/${id}.json`,english);
    for(const locale of locales.slice(1))await put(`data/i18n/${locale}/people/${id}.json`,{sourceHash:sourceHash(person),strings:Object.fromEntries(Object.keys(source).map(key=>[key,`Test ${locale} ${key}`])),translationProvenance:{kind:'ai-reviewed',sourceLocale:'en',sourceTextSha256:sourceHash(english.strings),reviewer:{kind:'ai',name:'Test fixture only'},reviewedKeys:Object.keys(source)}});
    const bytes=Buffer.alloc(1200,1);
    await put(`public/assets/portraits/${id}.jpg`,bytes);
    await put(`data/images/${id}.json`,{kind:'photo',src:`assets/portraits/${id}.jpg`,alt:'Test',credit:'Test fixture',license:'CC BY 4.0',licenseUrl:'https://creativecommons.org/licenses/by/4.0/',sourceUrl:'https://example.test/photo',verifiedAt:'2026-12-12'});
    await put(`data/research/editorial/${id}.json`,{reviewer:{kind:'ai',name:'Test fixture only'},reviewedAt:'2026-12-12',publicationReady:true,lifeStatusEvidence:'Test evidence only',portraitReview:{visualReview:'Test declaration only',sha256:sha(bytes)}});
    batch.people.push({id,domain,stars:4});plan.people.push({id,domain,influence});
  }
  await put('data/i18n/locales.json',{source:'zh',default:'zh',locales:['zh',...locales].map(id=>({id,enabled:true}))});
  await put('data/collections/test-global-batch.json',batch);await put('data/collections/test-global-plan.json',plan);
  // Deliberately unrelated legacy scope: the batch must honor sourceCollection.
  await put('data/collections/contemporary-1000.json',{people:[{id:'unrelated'}]});
  const run=()=>{try{return {code:0,report:JSON.parse(execFileSync(process.execPath,['scripts/check-batch.mjs','--batch','data/collections/test-global-batch.json'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}))};}catch(error){return {code:error.status,message:String(error.stderr)};}};
  return {root,put,get,batch,plan,run};
}

test('global batch uses its named archive and admits old unrated snapshots without changing them',async t=>{
  const {run}=await fixture(t),result=run();
  assert.equal(result.code,0,result.message);assert.equal(result.report.totalProfiles,9);
  assert.equal(result.report.newProfileHtmlPages,64);
  assert.equal(result.report.counts.reviewedForeignTranslations,48);
});

test('global gate rejects an incomplete target and an old canonical mutation',async t=>{
  const {put,batch,plan,run}=await fixture(t);
  await put('data/collections/test-global-plan.json',{...plan,targetCount:10});
  assert.match(run().message,/does not reach archive target/);
  await put('data/collections/test-global-plan.json',plan);
  await put('data/people/old-person.json',{id:'old-person',changed:true});
  assert.match(run().message,/prior canonical file changed/);
});

test('global gate binds new biography ratings, reviewed translations and actual portrait bytes',async t=>{
  const {put,get,run}=await fixture(t),file='data/people/test-science.json',person=await get(file);
  await put(file,{...person,influence:{...person.influence,stars:5}});
  assert.match(run().message,/rating drift/);
  await put(file,person);
  const target='data/i18n/fr/people/test-science.json',translation=await get(target);
  await put(target,{...translation,translationProvenance:{...translation.translationProvenance,sourceTextSha256:'0'.repeat(64)}});
  assert.match(run().message,/stale English intermediary/);
  await put(target,translation);
  await put('public/assets/portraits/test-science.jpg',Buffer.alloc(1200,2));
  assert.match(run().message,/photo differs from reviewed bytes/);
});
