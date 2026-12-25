// Adapted from Rehab Profi privacy.test.mjs: same fail-closed and abort/epoch invariants.
import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import {createHash} from 'node:crypto';
import {privacyConfig as prod} from '../privacy/config.js';
import {validRecord,createConsentController,createAnalyticsLifecycle,deploymentBlockers,safePage} from '../privacy/core.js';
import {createMetricaAdapter,createReceiptAdapter} from '../privacy/metrica.js';
const DAY=86400000,c={...prod,analyticsEnabled:true,operatorPolicyApproved:true,vendorPayloadReviewApproved:true,approvedProductionHosts:['test.invalid'],siteOrigin:'https://test.invalid',metricaCounterId:123456789};
const memory=()=>{const m=new Map();return {getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k),m};};
const setup=()=>{let now=Date.now();const storage=memory(),controller=createConsentController({config:c,storage,clock:()=>now});return {storage,controller,setTime:n=>now=n,now};};
const receipt=(p,now=Date.now())=>({schemaVersion:1,action:p.action,purpose:c.purpose,consentVersion:c.analyticsConsentVersion,receiptId:'1'.repeat(32),receivedAt:now,expiresAt:now+180*DAY,documentSha256:'a'.repeat(64)});
test('versioned independent choice, damaged/storage failure, expiry and unconfirmed withdrawal',()=>{
 const f=setup();f.storage.setItem('domUMorya_cookieChoice','accepted');f.controller.refresh();assert.equal(f.controller.state,'unknown');
 f.controller.choose('denied');assert.ok(!('token' in f.controller.record));f.controller.choose('granted');const token=f.controller.record.token;
 assert.equal(token.length,64);assert.equal(f.controller.record.operation,'allow');f.controller.choose('granted');assert.equal(f.controller.record.token,token);
 assert.equal(f.controller.record.receiptRequested,false);f.controller.requested(token);
 f.controller.choose('withdrawn');assert.equal(f.controller.state,'withdrawn');assert.equal(f.controller.choose('granted'),false);
 f.controller.withdrawn(token);assert.equal(f.controller.choose('granted'),true);
 assert.equal(validRecord(JSON.stringify(f.controller.record),{...c,analyticsConsentVersion:'new'}),null);
 f.setTime(f.now+181*DAY);assert.equal(f.controller.state,'unknown');
 const broken=createConsentController({config:c,storage:{getItem(){throw Error()},setItem(){throw Error()}}});assert.equal(broken.choose('granted'),false);assert.equal(broken.state,'unknown');
 assert.equal(validRecord('{broken',c),null);
});
test('unissued local choices can be withdrawn/re-granted; only legacy unapproved loopback withdrawal is repaired',async()=>{
 const f=setup();let requests=0;const adapter={start:async()=>assert.fail('preview start'),stop(){},event(){},pageview(){}};
 const lifecycle=(config,host,controller=f.controller)=>createAnalyticsLifecycle({config,host,controller,adapter,evidence:async()=>{requests++;throw Error('offline');},page:()=>({})});
 const local=lifecycle(prod,'127.0.0.1');
 for(let i=0;i<2;i++){f.controller.choose('granted');await local.sync();f.controller.choose('withdrawn');await local.sync();assert.equal(f.controller.record.operation,undefined);assert.equal(f.controller.record.token,undefined);}
 assert.equal(f.controller.choose('granted'),true);assert.equal(requests,0);
 const legacy={...f.controller.record,choice:'withdrawn',operation:'withdraw'};delete legacy.receiptRequested;
 f.storage.setItem(c.preferenceKey,JSON.stringify(legacy));f.controller.refresh();await local.sync();assert.equal(f.controller.choose('granted'),true);assert.equal(requests,0);
 for(const [host,marker] of [['test.invalid',undefined],['other.invalid',undefined],['127.0.0.1',true]]){
  const remote={...legacy};if(marker!==undefined)remote.receiptRequested=marker;
  f.storage.setItem(c.preferenceKey,JSON.stringify(remote));f.controller.refresh();await lifecycle(prod,host).sync();assert.equal(f.controller.record.operation,'withdraw');assert.equal(f.controller.choose('granted'),false);
 }
 assert.equal(requests,3);assert.equal(validRecord(JSON.stringify({...legacy,receiptRequested:'false'}),c),null);
 // If the pre-request marker cannot persist, no allow request may leave the page.
 const broken=memory(),b=createConsentController({config:c,storage:broken});b.choose('granted');broken.setItem=()=>{throw Error('full');};
 await lifecycle(c,'test.invalid',b).sync();assert.equal(requests,3);assert.equal(b.state,'unknown');
});
test('allow once then validate at 25h/48h/179d without changing original time; expiry stops',async()=>{
 const f=setup(),calls=[],adapter={start:async()=>calls.push('start'),pageview:()=>calls.push('hit'),event:n=>calls.push(n),stop:()=>{}};
 const requests=[],evidence=async p=>{requests.push(p);return receipt(p,f.now);};
 const life=()=>createAnalyticsLifecycle({config:c,host:'test.invalid',controller:f.controller,adapter,evidence,page:()=>({})});
 f.controller.choose('granted');const l=life();assert.equal(l.emit('phone_click'),false);await l.sync();await l.sync();assert.deepEqual(calls,['start','hit']);
 for(const hours of [25,48,179*24]){
  f.setTime(f.now+hours*3600000);f.controller.refresh();const next=life();await next.sync();
  const confirmed=f.controller.record;assert.equal(requests.at(-1).action,'validate');assert.ok(!('clientTime' in requests.at(-1)));
  assert.equal(confirmed.time,f.now);assert.equal(confirmed.expiry,f.now+180*DAY);
  f.controller.choose('granted');await next.sync();assert.deepEqual(f.controller.record,confirmed);
 }
 assert.equal(requests.filter(p=>p.action==='allow').length,1);
 f.setTime(f.now+180*DAY);assert.equal(l.emit('phone_click'),false);await l.sync();assert.equal(l.active,false);
});
test('preview host blocked and arbitrary local granted never start; no replay of denied goals',async()=>{
 assert.equal(prod.analyticsEnabled,true);assert.equal(prod.operatorPolicyApproved,true);assert.equal(prod.vendorPayloadReviewApproved,true);assert.equal(prod.metricaCounterId,113992596);assert.deepEqual(deploymentBlockers(prod,'zhk-dom-umorya.ru'),[]);assert.ok(deploymentBlockers(prod,'127.0.0.1').includes('host_unapproved'));
 for(const config of [prod,c]){const f=setup();let starts=0;f.controller.choose('granted');const l=createAnalyticsLifecycle({config,host:'test.invalid',controller:f.controller,
 adapter:{start:async()=>starts++,stop(){},event(){},pageview(){}},evidence:async()=>{throw Error('invalid token');},page:()=>({})});await l.sync();assert.equal(starts,0);assert.equal(l.emit('phone_click'),false);}
});
test('an explicit retry supersedes a pending validation with the same token and a fresh client time',async()=>{
 const storage=memory(),token='1'.padStart(64,'0'),requests=[];
 let now=Date.now(),holdValidation=false,rejectValidation,validateSignal,committedAt,changes=0,generated=0;
 const evidence=async (p,signal)=>{
  requests.push(p);
  assert.equal(p.token,token);
  if(p.action==='validate'){
   if(!holdValidation)throw Error('receipt unavailable');
   validateSignal=signal;return new Promise((_,reject)=>{rejectValidation=()=>reject(Error('late validation failure'));});
  }
  assert.equal(p.clientTime,now);
  if(requests.length===1)throw Error('first allow failed before write');
  committedAt=now;return receipt(p,committedAt);
 };
 function newTab(){
  const controller=createConsentController({config:c,storage,clock:()=>now,randomToken:()=>(++generated).toString(16).padStart(64,'0'),onChange:()=>changes++});
  const lifecycle=createAnalyticsLifecycle({config:c,host:'test.invalid',controller,evidence,page:()=>({}),
   adapter:{start:async()=>{},stop(){},pageview(){},event(){}}});
  return {controller,lifecycle};
 }
 let {controller,lifecycle}=newTab();
 controller.choose('granted');await lifecycle.sync();assert.equal(lifecycle.active,false);
 now+=600000;
 ({controller,lifecycle}=newTab());
 await lifecycle.sync();controller.refresh();await lifecycle.sync();
 assert.deepEqual(requests.map(p=>p.action),['allow','validate','validate']);
 assert.equal(lifecycle.active,false);
 holdValidation=true;const stale=lifecycle.sync();
 const before=changes;
 assert.equal(controller.choose('granted'),true);assert.equal(changes,before+1);
 await lifecycle.sync();assert.equal(validateSignal.aborted,true);
 rejectValidation();await stale;
 assert.equal(lifecycle.active,true);
 assert.equal(generated,1);
 assert.equal(controller.record.time,committedAt);
 assert.equal(controller.record.expiry,committedAt+180*DAY);
 assert.deepEqual(requests.map(p=>p.action),['allow','validate','validate','validate','allow']);
});
test('late receipt or vendor fetch, cross-tab withdrawal and retry never resurrect analytics',async()=>{
 for(const slow of ['receipt','tag']){const f=setup();let finish,starts=0,hits=0;const requests=[];
 const evidence=p=>{requests.push(p);if(p.action==='withdraw')throw Error('offline');return slow==='receipt'?new Promise(r=>finish=()=>r(receipt(p))):Promise.resolve(receipt(p));};
 const l=createAnalyticsLifecycle({config:c,host:'test.invalid',controller:f.controller,evidence,page:()=>({}),adapter:{start:()=>{starts++;return new Promise(r=>finish=r);},stop(){},pageview(){hits++;},event(){}}});
 f.controller.choose('granted');const pending=l.sync();await new Promise(r=>setImmediate(r));f.controller.choose('withdrawn');await l.sync();finish();await pending;
 assert.equal(hits,0);assert.equal(l.active,false);assert.equal(starts,slow==='tag'?1:0);assert.equal(f.controller.state,'withdrawn');assert.equal(f.controller.record.operation,'withdraw');
 const b=createConsentController({config:c,storage:f.storage});assert.equal(b.state,'withdrawn');assert.equal(b.choose('granted'),false);
 }
});
test('a forged granted flag cannot issue allow on reload; only explicit choice may issue',async()=>{
 const f=setup();f.controller.choose('granted');const fresh=createConsentController({config:c,storage:f.storage});const requests=[];
 const l=createAnalyticsLifecycle({config:c,host:'test.invalid',controller:fresh,adapter:{start:async()=>{throw Error('must not start');},stop(){},event(){},pageview(){}},
 evidence:async p=>{requests.push(p);throw Error('unknown token');},page:()=>({})});await l.sync();assert.equal(requests[0].action,'validate');assert.equal(l.active,false);
});
test('cancelled real adapter never evaluates late source; only known analytics storage is purged',async()=>{
 let finish;const storage=memory(),cookies=[],calls=[],scripts=[];
 const w={location:{hostname:'test.invalid'},localStorage:storage,ym:(...a)=>calls.push(a),fetch:()=>new Promise(r=>finish=()=>r({ok:true,text:async()=>"throw Error('late vendor executed')"}))};
 const d={head:{append:s=>scripts.push(s)},createElement:()=>({remove(){}}),set cookie(c){cookies.push(c);}};
 const a=createMetricaAdapter({window:w,document:d,config:c,page:()=>({url:c.siteOrigin,referer:''})}),abort=new AbortController();
 storage.setItem('unrelated','keep');storage.setItem('_ym_uid','delete');const start=a.start(abort.signal);abort.abort();a.stop();finish();await assert.rejects(start);
 assert.equal(scripts.length,0);assert.equal(calls.length,0);assert.equal(storage.getItem('unrelated'),'keep');assert.equal(storage.getItem('_ym_uid'),null);assert.ok(cookies.length);
});
test('estate campaign/unknown neutral source/AI roots/advertising IDs work; private markers block raw context',()=>{
 for(const pathname of ['/','/index.html','/privacy.html','/consent-analytics.html'])for(const search of ['?utm_source=yandex_business&utm_campaign=dom_u_morya','?utm_source=estatepartner&utm_medium=referral&utm_campaign=new_flats_2026','?utm_source=chatgpt','?yclid=1234567890123456789','?utm_referrer=perplexity.ai']){
 const loc={pathname,search,hash:'#plans'},before=JSON.stringify(loc);assert.ok(safePage(loc,c.siteOrigin,{anchors:['plans'],referrer:'https://estatepartner.example/'}));assert.equal(JSON.stringify(loc),before);}
 for(const query of ['?phone=79529568875','?utm_campaign=private_name','?utm_campaign=79529568875','?utm_campaign=test%40example.invalid','?utm_source=yandex&token=private','?utm_source=yandex&utm_source=google'])assert.equal(safePage({pathname:'/',search:query},c.siteOrigin,{}).url,c.siteOrigin+(query.includes('&token')?'/?utm_source=yandex':'/'));
 for(const raw of ['https://chatgpt.com/c/PRIVATE_TOKEN','https://partner.example/?email=PRIVATE_EMAIL'])assert.equal(safePage({pathname:'/',search:''},c.siteOrigin,{referrer:raw}).referer,new URL(raw).origin+'/');
 assert.equal(safePage({pathname:'/',hash:'#PRIVATE_TOKEN'},c.siteOrigin,{anchors:['plans']}),null);
 const internal=c.siteOrigin+'/?utm_source=estatepartner&utm_campaign=dom_u_morya';assert.equal(safePage({pathname:'/privacy.html'},c.siteOrigin,{referrer:internal}).referer,c.siteOrigin+'/');
 assert.equal(safePage({pathname:'/privacy.html'},c.siteOrigin,{referrer:c.siteOrigin+'/?token=PRIVATE_TOKEN'}).referer,c.siteOrigin+'/');
});
test('receipt adapter checks operation/expiry and immutable server document matches public artifact',async()=>{
 const p={action:'validate',purpose:c.purpose,consentVersion:c.analyticsConsentVersion};
 const a=createReceiptAdapter(async()=>({ok:true,json:async()=>receipt(p)}),'/api/analytics-consent.php');assert.ok(await a(p));
 for(const patch of [{action:'allow'},{expiresAt:0},{mode:'mock-only'}])await assert.rejects(createReceiptAdapter(async()=>({ok:true,json:async()=>({...receipt(p),...patch})}),'x')(p));
 const text=fs.readFileSync('ops/analytics/consent-analytics-2026-12-16-v4.txt','utf8');const php=fs.readFileSync('api/analytics-document.php','utf8');assert.ok(php.includes(text));
 const main=fs.readFileSync('consent-analytics.html','utf8').split('<main ')[1].split('<nav class="document-links"')[0].replace(/<nav[\s\S]*?<\/nav>/,'');
 const visible=[...main.matchAll(/<(p|h1|h2)\b[^>]*>([\s\S]*?)<\/\1>/g)].map(m=>m[2].replace(/<[^>]+>/g,'')).join('\n\n')+'\n';
 assert.equal(visible,text);
 const digest=createHash('sha256').update(text).digest('hex');assert.equal(digest.length,64);
 for(const name of ['index.html','privacy.html','consent-personal-data.html','consent-analytics.html']){const html=fs.readFileSync(name,'utf8');assert.ok(html.includes('data-privacy-settings'));assert.ok(html.includes('privacy/privacy.js'));assert.ok(!html.includes('mc.yandex.ru'));
  const pinned=name==='consent-personal-data.html';
  if(pinned)assert.equal(createHash('sha256').update(html).digest('hex'),'acf8e9db2e1b7a0720cac98e141406b983231cbb2233fcf5ffed7e898917bdec');
  const footer=(pinned?fs.readFileSync('privacy/privacy.js','utf8'):html).match(/<footer[\s\S]*?<\/footer>/)[0];
  if(name!=="index.html")assert.equal(footer,fs.readFileSync('templates/footer.html','utf8').trimEnd(),name+': shared footer');
  assert.equal((footer.match(/href="privacy\.html"/g)||[]).length,name==="index.html"?1:0);
  assert.equal((footer.match(/data-privacy-settings/g)||[]).length,1);
  assert.doesNotMatch(footer,/href="consent-|Информация о проекте|footer-disclosure|не является застройщиком/);
  for(const copy of ['© 2026 ЖК «Дом у моря»','Информация не является публичной офертой']){
   assert.ok(footer.includes(copy),name+': '+copy);
  }
  assert.doesNotMatch(footer,/Агентство недвижимости|Застройщик ЖК|ИП Саврасова|ИНН 366210396814|ОГРНИП 318366800035941/,name+': business details remain in legal documents, not in the footer');
 }
 for(const copy of ['Саврасова Елена Анатольевна','<dt>ИНН</dt><dd>366210396814</dd>','<dt>ОГРНИП</dt><dd>318366800035941</dd>']){
  assert.ok(fs.readFileSync('privacy.html','utf8').includes(copy),'privacy.html keeps the operator identity: '+copy);
 }
 assert.ok(!fs.readFileSync('script.js','utf8').includes('domUMorya_cookieChoice'));
 const analyticsPage=fs.readFileSync('consent-analytics.html','utf8');assert.match(analyticsPage,/<meta name="robots" content="noindex,follow">/);assert.ok(!fs.readFileSync('scripts/seo.mjs','utf8').includes("'consent-analytics.html'"));
});
