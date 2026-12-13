import test from 'node:test';
import assert from 'node:assert/strict';
import {completedBatchCutoffs,assertProfileCutoff,batchReviewWindow,assertBatchReviewDay} from '../scripts/editorial-cutoff.mjs';

const collection={id:'contemporary-1000',cutoffDate:'2026-11-13',people:[{id:'new-person'},{id:'earlier-person'}]};
const completed={sourceCollection:collection.id,status:'complete',cutoffDate:'2026-11-16',reviewedAt:'2026-11-16',people:[{id:'new-person'}]};
const profile=(id,date,verifiedAt='2026-11-16')=>({id,verifiedAt,timeline:[{date}]});

test('an explicit actual review window accepts different real days without changing the factual cutoff',()=>{
 const batch={cutoffDate:'2026-11-13',reviewedAt:'2026-11-16',reviewWindow:{from:'2026-11-14',through:'2026-11-16'}};
 assert.deepEqual(batchReviewWindow(batch,'2026-11-16'),{from:'2026-11-14',through:'2026-11-16'});
 for(const date of ['2026-11-14','2026-11-15','2026-11-16'])assertBatchReviewDay(batch,date,'2026-11-16');
 assert.throws(()=>assertBatchReviewDay(batch,'2026-11-13','2026-11-16'),/outside actual batch review window/);
 assert.throws(()=>assertBatchReviewDay({...batch,reviewWindow:undefined},'2026-11-14','2026-11-16'),/outside actual batch review window/);
 for(const bad of [{...batch,reviewWindow:{from:'2026-11-12',through:'2026-11-16'}},{...batch,reviewWindow:{from:'2026-11-16',through:'2026-11-14'}},{...batch,reviewWindow:{from:'2026-11-14',through:'2026-11-15'}}])assert.throws(()=>batchReviewWindow(bad,'2026-11-16'),/Invalid actual batch review window/);
 assert.throws(()=>batchReviewWindow(batch,'2026-11-15'),/Invalid actual batch review window/);
});

test('a completed later batch admits new facts without redating earlier profiles or raw research',()=>{
  const cutoffs=completedBatchCutoffs(collection,[completed],'2026-11-16');
  assertProfileCutoff(profile('new-person','2026-11-15'),cutoffs.get('new-person'));
  assert.throws(()=>assertProfileCutoff(profile('earlier-person','2026-11-15'),cutoffs.get('earlier-person')),/event after editorial cutoff/);
  assert.equal(collection.cutoffDate,'2026-11-13');
  assert.equal(completed.cutoffDate,'2026-11-16');
});

test('incomplete or unrelated batches cannot authorize a newer factual cutoff',()=>{
  for(const batch of [{...completed,status:'in-progress'},{...completed,sourceCollection:'another-collection'}]){
    const cutoff=completedBatchCutoffs(collection,[batch],'2026-11-16').get('new-person');
    assert.throws(()=>assertProfileCutoff(profile('new-person','2026-11-15'),cutoff),/event after editorial cutoff/);
  }
});

test('future events and an unreviewed later cutoff remain blocked with date precision preserved',()=>{
  const cutoff=completedBatchCutoffs(collection,[completed],'2026-11-16').get('new-person');
  assertProfileCutoff(profile('new-person','2026-11'),cutoff);
  assertProfileCutoff(profile('new-person','2026'),cutoff);
  assert.throws(()=>assertProfileCutoff(profile('new-person','2026-11-17'),cutoff),/event after editorial cutoff/);
  assert.throws(()=>assertProfileCutoff(profile('new-person','2026-11-15','2026-11-13'),cutoff),/exceeds actual profile review/);
});

test('invalid completed dates and unexpected people fail before a cutoff is granted',()=>{
  for(const batch of [{...completed,cutoffDate:'2026-02-30'},{...completed,cutoffDate:'2026-11-17'},{...completed,reviewedAt:'2026-11-17'},{...completed,people:[{id:'unknown'}]},{...completed,people:[{id:'new-person'},{id:'new-person'}]}])assert.throws(()=>completedBatchCutoffs(collection,[batch],'2026-11-16'));
});

test('archive snapshots retain old dates and a multi-source completed batch updates only named overlaps',()=>{
 const archive={id:'global-plan',cutoffDate:'2026-11-30',people:[{id:'earlier-person',baselineCutoffDate:'2026-11-13'},{id:'new-person'}]};
 const batch={sourceCollection:'global-plan',sourceCollections:[collection.id],status:'complete',cutoffDate:'2026-11-30',reviewedAt:'2026-12-12',people:[{id:'new-person'},{id:'outside-old-collection'}]};
 assert.equal(completedBatchCutoffs(archive,[],'2026-12-12').get('earlier-person'),'2026-11-13');
 const mapped=completedBatchCutoffs(collection,[batch],'2026-12-12');assert.equal(mapped.get('new-person'),'2026-11-30');assert.equal(mapped.get('earlier-person'),'2026-11-13');
 assert.throws(()=>completedBatchCutoffs(archive,[batch],'2026-12-12'),/unknown/);
 assert.throws(()=>completedBatchCutoffs({...archive,people:[{id:'invalid',baselineCutoffDate:'2026-12-01'}]},[],'2026-12-12'),/baseline cutoff/);
});
