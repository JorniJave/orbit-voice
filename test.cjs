const assert = require('node:assert/strict');
const {isLocked,withLock}=require('./src/util/locks');
(async()=>{
 const key='create:g:u:a';
 let finish;
 const gate=new Promise(resolve=>{finish=resolve});
 const first=withLock(key,()=>gate);
 assert(isLocked(key));
 assert(!isLocked('create:g:u:b'));
 let entered=false;
 const second=withLock(key,()=>{entered=true});
 assert(!entered);
 finish();
 await Promise.all([first,second]);
 assert(entered);
 await assert.rejects(withLock(key,()=>{throw Error('offline')}));
 assert(!isLocked(key));
})();
