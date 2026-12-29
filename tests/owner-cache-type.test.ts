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
test('storage page has max upload + Save + KV by type warm/delete; cache page does not', () => {
  const owner=readFileSync(new URL('../src/web/components/you/OwnerSection.tsx',import.meta.url),'utf8');
  // Jim, 27 Dec 2026: these moved from Cache settings to Storage.
  const storage=owner.slice(owner.indexOf("{page === 'storage'"),owner.indexOf("{page === 'converters'"));
  const cache=owner.slice(owner.indexOf("{page === 'cache'"),owner.indexOf("{page === 'email'"));
  for (const needle of [/KV max file \(MB\)/,/B2 max upload \(MB\)/,/Save storage settings/,/KV by type/,/Warm KV/,/Delete KV/]) {
    assert.match(storage,needle); assert.doesNotMatch(cache,needle);
  }
  assert.match(cache,/Save cache settings/);
  const route=readFileSync(new URL('../src/worker/routes/owner.ts',import.meta.url),'utf8');
  // Legacy KV-original papers never selected for delete.
  assert.match(route,/storage_provider='b2'/);
});

const callPath=(app:any,path:string,body?:any)=>app.request(path,body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)},env,{waitUntil:()=>{},passThroughOnException:()=>{}});

test('cache-paper-type + cache-course + courses-search owner only, validate input', async () => {
  assert.equal((await callPath(appAs(null),'/api/owner/cache-paper-type',{paperType:'Mid',action:'warm'})).status,403);
  assert.equal((await callPath(appAs('owner@x.test'),'/api/owner/cache-paper-type',{paperType:'Sessional1',action:'warm'})).status,400);
  const ok=await callPath(appAs('owner@x.test'),'/api/owner/cache-paper-type',{paperType:'Mid',action:'delete'});
  assert.equal(ok.status,200); assert.deepEqual(await ok.json(),{done:0,remaining:0});
  assert.equal((await callPath(appAs(null),'/api/owner/cache-course',{courseCode:'CSC241',action:'warm'})).status,403);
  assert.equal((await callPath(appAs('owner@x.test'),'/api/owner/cache-course',{courseCode:"CSC241' OR '1'='1",action:'warm'})).status,400);
  assert.equal((await callPath(appAs('owner@x.test'),'/api/owner/cache-course',{courseCode:'',action:'warm'})).status,400);
  // Fake DB has no cached rows: delete is a no-op 200.
  const one=await callPath(appAs('owner@x.test'),'/api/owner/cache-course',{courseCode:'csc241',action:'delete'});
  assert.equal(one.status,200); assert.deepEqual(await one.json(),{done:0,remaining:0});
  assert.equal((await callPath(appAs(null),'/api/owner/courses-search?q=CSC241')).status,403);
  const search=await callPath(appAs('owner@x.test'),'/api/owner/courses-search?q=CSC241');
  assert.equal(search.status,200); assert.deepEqual(await search.json(),{courses:[]});
});

test('papers row expands to Mid/Final/Quiz + one-course picker (Jim: one course, not a single paper)', () => {
  const owner=readFileSync(new URL('../src/web/components/you/OwnerSection.tsx',import.meta.url),'utf8');
  for (const needle of [/papersOpen/,/paperTypes/,/One course/,/Search course/,/cache-paper-type/,/cache-course/,/courses-search/,/of \{coursePick.total\} in KV/]) {
    assert.match(owner,needle);
  }
  const route=readFileSync(new URL('../src/worker/routes/owner.ts',import.meta.url),'utf8');
  // Other bucket for non Mid/Final/Quiz types; B2-only scope.
  assert.match(route,/ELSE 'Other' END/);
  assert.match(route,/storage_provider='b2' AND storage_key IS NOT NULL/);
  // Cache mode Off blocks warming.
  assert.match(route,/Cache mode is Off/);
  // One course = every paper of that course, grouped search with
  // catalogue name; the single-paper endpoints are gone.
  assert.match(route,/UPPER\(course_code\)=/);
  assert.match(route,/GROUP BY UPPER\(p\.course_code\)/);
  assert.doesNotMatch(owner,/One paper|papers-search/);
  assert.doesNotMatch(route,/papers-search|cache-paper'/);
});
