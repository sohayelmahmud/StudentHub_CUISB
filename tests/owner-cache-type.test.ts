import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { ownerRoutes } from '../src/worker/routes/owner.ts';

const fakeDb = () => ({ prepare: () => { const s:any={bind:()=>s,first:async()=>({n:0}),all:async()=>({results:[]}),run:async()=>({})}; return s; } });
function appAs(email:string|null){ const app=new Hono<any>(); app.use('*',async(c,next)=>{ if(email)c.set('user',{id:'u1',email}); await next(); }); app.route('/',ownerRoutes); return app; }
const env={gpa_db:fakeDb(),ADMIN_EMAILS:'owner@x.test',PAPERS:{delete:async()=>{},put:async()=>{}}};
const call=(app:any,body:any)=>app.request('/api/owner/cache-type',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)},env,{waitUntil:()=>{},passThroughOnException:()=>{}});

test('cache-type owner only, validates type/action', async () => {
  assert.equal((await call(appAs(null),{type:'slides',action:'delete'})).status,403);
  assert.equal((await call(appAs('owner@x.test'),{type:'bogus',action:'delete'})).status,400);
  const ok=await call(appAs('owner@x.test'),{type:'slides',action:'delete'});
  assert.equal(ok.status,200); assert.deepEqual(await ok.json(),{done:0,remaining:0});
});
test('cache page has max upload + KV by type warm/delete', () => {
  const owner=readFileSync(new URL('../src/web/components/you/OwnerSection.tsx',import.meta.url),'utf8');
  assert.match(owner,/KV max file \(MB\)/); assert.match(owner,/B2 max upload \(MB\)/); assert.match(owner,/KV by type/);
  assert.match(owner,/Warm KV/); assert.match(owner,/Delete KV/);
  const route=readFileSync(new URL('../src/worker/routes/owner.ts',import.meta.url),'utf8');
  // Legacy KV-original papers never selected for delete.
  assert.match(route,/storage_provider='b2'/);
});
