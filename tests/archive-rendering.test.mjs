import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,cp,readFile,writeFile,rm,readdir} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {JSDOM} from 'jsdom';

test('an active archive renders old unrated profiles in all languages and keeps pending names unpublished',async t=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'bignames-archive-render-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const project=new URL('../',import.meta.url),ids=['elon-musk','confucius'];
 const copy=async file=>{const target=path.join(root,file);await mkdir(path.dirname(target),{recursive:true});await cp(new URL(file,project),target,{recursive:true});};
 await copy('scripts');
 await cp(new URL('public',project),path.join(root,'public'),{recursive:true,filter:file=>!file.split(path.sep).includes('portraits')});
 for(const file of ['data/taxonomy.json','data/i18n/locales.json'])await copy(file);
 const locales=JSON.parse(await readFile(new URL('data/i18n/locales.json',project),'utf8')).locales.filter(l=>l.enabled);
 for(const locale of locales){
  await copy(`data/i18n/${locale.id}/ui.json`);
  if(locale.id!=='zh')await copy(`data/i18n/${locale.id}/ui-source.json`);
  for(const id of ids)if(locale.id!=='zh')await copy(`data/i18n/${locale.id}/people/${id}.json`);
 }
 const people=[];
 for(const id of ids){
  await copy(`data/people/${id}.json`);await copy(`data/images/${id}.json`);
  const person=JSON.parse(await readFile(new URL(`data/people/${id}.json`,project),'utf8'));
  assert.equal(person.influence,undefined,'Fixture relies on preserved legacy unrated data');
  const image=JSON.parse(await readFile(new URL(`data/images/${id}.json`,project),'utf8'));
  await copy(`public/${image.src}`);
  people.push({id,name:person.name,enName:person.enName,domain:person.domains[0],domains:person.domains,regions:person.regions,legacyProfile:true});
 }
 const pending={id:'pending-test-only',name:'临时测试候选',enName:'Temporary Test Candidate',domain:'science',domains:['science'],regions:['asia'],influence:{stars:3,scope:'field',reviewStatus:'provisional'}};
 const put=async(file,value)=>{await mkdir(path.dirname(path.join(root,file)),{recursive:true});await writeFile(path.join(root,file),JSON.stringify(value));};
 await put('data/candidates.json',[...people,pending]);
 await put('data/collections/active.json',{collection:'test-archive'});
 await put('data/collections/test-archive.json',{id:'test-archive',kind:'archive-plan',targetCount:3,cutoffDate:'2026-11-30',people:[...people,pending]});
 execFileSync(process.execPath,['scripts/build.mjs'],{cwd:root,stdio:'pipe',env:{...process.env,SITE_URL:'https://example.test/archive/'}});
 for(const locale of locales){
  const prefix=locale.id==='zh'?'':`${locale.id}/`;
  const dom=new JSDOM(await readFile(path.join(root,'dist',prefix,'candidates.html'),'utf8'));t.after(()=>dom.window.close());
  const d=dom.window.document;
  assert.equal(d.querySelectorAll('[data-candidate]').length,3);
  assert.equal(d.querySelector('[data-campaign-count="published"]').textContent,'2');
  assert.equal(d.querySelector('[data-campaign-count="collected"]').textContent,'2');
  assert.equal(d.querySelector('[data-campaign-count="pending"]').textContent,'1');
  assert.equal(d.querySelector('[data-id="elon-musk"]').dataset.stars,'0');
  assert(!d.querySelector('[data-id="pending-test-only"] a'));
  assert(!/undefined|NaN/.test(d.body.textContent));
  for(const [id,status] of [['elon-musk','living'],['confucius','deceased']]){
   const page=new JSDOM(await readFile(path.join(root,'dist',prefix,'people',id,'index.html'),'utf8'));t.after(()=>page.window.close());
   assert.equal(page.window.document.querySelector('.profile-photo .person-portrait').dataset.lifeStatus,status);
  }
 }
 assert(!((await readdir(path.join(root,'dist','people'))).includes(pending.id)));
});
