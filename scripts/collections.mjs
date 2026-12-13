import {readFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

export const DEFAULT_COLLECTION='contemporary-1000';
export async function loadCollection(root,{id,optional=false}={}) {
  let selected=id,configured=false;
  if(selected===undefined){
    try{selected=JSON.parse(await readFile(path.join(root,'data/collections/active.json'),'utf8')).collection;configured=true;}
    catch(error){if(error.code!=='ENOENT')throw error;selected=DEFAULT_COLLECTION;}
  }
  assert(typeof selected==='string'&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(selected),'Invalid active collection identifier');
  const relative=`data/collections/${selected}.json`;let collection;
  try{collection=JSON.parse(await readFile(path.join(root,relative),'utf8'));}
  catch(error){if(optional&&!configured&&id===undefined&&error.code==='ENOENT')return null;throw error;}
  if(Array.isArray(collection))collection={id:selected,people:collection,targetCount:collection.length,cutoffDate:'2026-11-13'};
  assert(Array.isArray(collection.people),'Active collection must contain a people array');
  assert.equal(new Set(collection.people.map(p=>p.id)).size,collection.people.length,'Duplicate person in active collection');
  return {id:selected,path:relative,collection};
}
