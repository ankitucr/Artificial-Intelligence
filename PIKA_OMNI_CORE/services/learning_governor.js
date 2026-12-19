'use strict';
// Learning governor: pure helpers that keep the learn-use loop honest.
// Problems this exists to prevent (all observed in a real 40-hour Termux run, cycles 564 to 2518):
//  1. A loop that makes no progress kept running every 30 seconds for two days.
//  2. Maintenance replay re-ran the same ~100 stored snapshots through the same skills about 150 times,
//     inflating usage counters and success rates with no new information.
//  3. A permanent error (HTTP 404) was retried three times before the repository was dropped.

const STALL_THRESHOLD=5;            // cycles without new studied files before backing off
const MAX_BACKOFF_MS=15*60*1000;    // never sleep longer than this because of a stall

// Exponential backoff after STALL_THRESHOLD cycles in a row with no new files studied.
function backoffDelay(baseMs,noProgressCycles){
 const base=Number(baseMs)||0,stalled=Number(noProgressCycles)||0;
 if(stalled<STALL_THRESHOLD||base<=0)return base;
 const factor=Math.pow(2,Math.min(10,stalled-STALL_THRESHOLD+1));
 return Math.max(base,Math.min(MAX_BACKOFF_MS,base*factor));
}

// A cycle made progress only if it studied new source files, a new repository or created a skill.
function cycleProgressed(report){
 return Number(report&&report.files)>0||Number(report&&report.repositories)>0||Number(report&&report.skills_created)>0;
}

// Errors that cannot heal by retrying the same request.
function isPermanentSourceError(message){
 return /\bHTTP (404|410|451)\b/.test(String(message||''));
}

// Fingerprint of the skill code that replay would exercise. Replay is a regression check, so it only
// needs to run again when a skill is added or its version or recipe changes.
function replayFingerprint(registry){
 return(Array.isArray(registry&&registry.skills)?registry.skills:[])
  .map(skill=>skill.id+'@'+(Number(skill.version)||1)+'/'+(Number(skill.recipe_version)||0))
  .sort().join('|');
}

// Replay must not count as learning. Live counters (uses, last_used_at) are restored after a replay and
// the work is recorded separately as replay_runs. last_result is kept so that a replay regression is visible.
function snapshotCounters(registry){
 const before=new Map();
 for(const skill of(registry&&registry.skills)||[])before.set(skill.id,{uses:skill.uses,last_used_at:skill.last_used_at});
 return before;
}
function restoreLiveCounters(registry,before){
 for(const skill of(registry&&registry.skills)||[]){
  const prior=before.get(skill.id);
  if(!prior)continue;
  const delta=(Number(skill.uses)||0)-(Number(prior.uses)||0);
  if(delta>0)skill.replay_runs=(Number(skill.replay_runs)||0)+delta;
  if(prior.uses===undefined)delete skill.uses;else skill.uses=prior.uses;
  if(prior.last_used_at===undefined)delete skill.last_used_at;else skill.last_used_at=prior.last_used_at;
 }
}

module.exports={STALL_THRESHOLD,MAX_BACKOFF_MS,backoffDelay,cycleProgressed,isPermanentSourceError,replayFingerprint,snapshotCounters,restoreLiveCounters};
