import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {loadCollection} from '../scripts/collections.mjs';

async function fixture(t){const root=await mkdtemp(path.join(tmpdir(),'bignames-collections-'));t.after(()=>rm(root,{recursive:true,force:true}));await mkdir(path.join(root,'data/collections'),{recursive:true});const put=(name,value)=>writeFile(path.join(root,'data/collections',name+'.json'),JSON.stringify(value));return {root,put};}
test('legacy checkouts keep their original roster while an explicit active plan selects another',async t=>{
 const {root,put}=await fixture(t);await put('contemporary-1000',{people:[{id:'legacy-research'}]});await put('global-1200-2026',{people:[{id:'published-snapshot'},{id:'new-person'}]});
 assert.equal((await loadCollection(root)).collection.people.length,1);
 await put('active',{collection:'global-1200-2026'});assert.equal((await loadCollection(root)).collection.people.length,2);
 assert.equal((await loadCollection(root,{id:'contemporary-1000'})).collection.people.length,1);
});
test('an absent optional historical roster is allowed, but a configured missing or unsafe plan fails',async t=>{
 const {root,put}=await fixture(t);assert.equal(await loadCollection(root,{optional:true}),null);
 await put('active',{collection:'missing'});await assert.rejects(loadCollection(root,{optional:true}),/ENOENT/);
 await put('active',{collection:'../../secret'});await assert.rejects(loadCollection(root),/Invalid active/);
 await put('active',{});await assert.rejects(loadCollection(root),/Invalid active/);
});
test('duplicate people in an active archive plan are rejected',async t=>{
 const {root,put}=await fixture(t);await put('global',{people:[{id:'same'},{id:'same'}]});await assert.rejects(loadCollection(root,{id:'global'}),/Duplicate person/);
});
