const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {browser,stable,maskMap,root}=require('./helpers.cjs');
const base=process.env.LEAD_QA_URL,temp=process.env.LEAD_QA_DIR;
if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)||!temp)throw Error('Only temporary local PHP QA is allowed');
const mails=()=>fs.existsSync(path.join(temp,'fake-mail.json'))?JSON.parse(fs.readFileSync(path.join(temp,'fake-mail.json'))):[];
const reset=()=>{fs.writeFileSync(path.join(temp,'state/state.json'),JSON.stringify({items:{},rates:{}}),{mode:0o600});fs.rmSync(path.join(temp,'fake-mail.json'),{force:true});};
const out=path.join(root,'.test-output/form-002');fs.mkdirSync(out,{recursive:true});
async function fill(p){await p.locator('#contactName').fill('Синтетический тест');await p.locator('#contactPhone').fill('70000000000');await p.locator('#contactOK').check();}
(async()=>{const b=await browser();try{
 for(const width of [1440,768,390,320]){
  reset();const p=await b.newPage({viewport:{width,height:width<500?844:1000}});const errors=[];p.on('pageerror',e=>errors.push(e.message));await maskMap(p);
  await p.goto(base+'/?form-qa');await stable(p);await p.locator('#cookie-decline').click();
  await p.locator('[data-do=askFlat]').first().click();
  assert.match(await p.locator('.requestInfo').innerText(),/Квартира № 6/);
  assert.equal(await p.locator('#contactOK').isChecked(),false);
  await p.locator('#requestForm').screenshot({path:path.join(out,`form-${width}.png`)});
  await fill(p);await p.waitForFunction(()=>!document.querySelector('.checkRequest').disabled);
  // Live-enabled UI must hide the disabled-service notice without removing the fallback.
  assert.equal(await p.locator('#form-status').textContent(),'');
  let posted; p.on('request',r=>{if(r.method()==='POST')posted=r;});
  await p.locator('.checkRequest').click();await p.waitForFunction(()=>document.getElementById('form-status').textContent === 'Заявка принята');
  assert.equal(mails().length,1);assert.match(mails()[0].body,/Квартира № 6 \(лот 22825\)/);
  assert.equal(posted.postDataJSON().lotId,'22825');assert.equal(posted.postDataJSON().phone,'+70000000000');
  assert.equal(posted.postDataJSON().consent,true);assert.equal(await p.locator('#contactOK').count(),0);
  // A 202 is a completed request, not another request for consent.
  assert.equal(await p.locator('#consentError').isVisible(),false);
  assert.equal(await p.locator('#requestForm input').count(),0);
  assert.equal(await p.locator('.checkRequest').count(),0);
  assert.equal(await p.locator('#form-status').isVisible(),true);
  const reply=await fetch(base+'/api/lead.php',{method:'POST',headers:{'Content-Type':'application/json','Origin':base,'X-Lead-Request':'1','Idempotency-Key':posted.headers()['idempotency-key']},body:posted.postData()});
  assert.equal(reply.status,202);assert.match(reply.headers.get('cache-control'),/no-store/);assert.equal(mails().length,1);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.deepEqual(errors,[]);
  await p.locator('#form-status').focus();assert.equal(await p.locator('#form-status').evaluate(e=>e===document.activeElement),true);
  await p.close();console.log('PASS PHP HTTP/browser selected lot, consent, UTF-8 mail, replay and accessibility '+width);
 }
 // The running JavaScript in a tab opened before WEBSITE lacks lotPrice.
 reset();
 const legacy=await b.newPage({viewport:{width:390,height:844}});
 await maskMap(legacy);
 const historical='1e3ecac8d72034d9ce4bc8a71b365796e5d07a59:'
 for(const file of ['index.html','styles.css','content-model.js']){
   const body=execFileSync('git',['show',historical+file],{cwd:root,maxBuffer:2e6})
   await legacy.route(url=>url.pathname===(file==='index.html'?'/':'/'+file),r=>r.fulfill({body,contentType:file.endsWith('html')?'text/html':file.endsWith('css')?'text/css':'text/javascript'}))
 }
 const oldScript=execFileSync('git',['show','1e3ecac8d72034d9ce4bc8a71b365796e5d07a59:script.js'],{cwd:root});
 await legacy.route(url=>url.pathname==='/script.js', route=>route.fulfill({contentType:'text/javascript',body:oldScript}));
 await legacy.goto(base+'/?form-qa');await stable(legacy);await legacy.locator('#cookie-decline').click();
 await legacy.locator('#plans-grid [data-action="ask-plan"]').first().click();
 await legacy.fill('#name-input','Синтетический тест');await legacy.fill('#phone-input','70000000000');await legacy.check('#consent-input');
 await legacy.waitForFunction(()=>document.getElementById('form-availability').hidden===false);
 assert.equal(await legacy.locator('#submit-btn').isDisabled(),true);
 assert.equal(mails().length,0);
 // Isolate the older catalog payload check from the independent consent version check.
 await legacy.unroute('**/script.js*');
 const currentConsent=oldScript.toString().replaceAll('2026-10-31','2026-12-16');
 await legacy.route(url=>url.pathname==='/script.js', route=>route.fulfill({contentType:'text/javascript',body:currentConsent}));
 await legacy.goto(base+'/?form-qa');await stable(legacy);
 await legacy.locator('#plans-grid [data-action="ask-plan"]').first().click();
 await legacy.fill('#name-input','Синтетический тест');await legacy.fill('#phone-input','70000000000');await legacy.check('#consent-input');
 await legacy.waitForFunction(()=>!document.getElementById('submit-btn').disabled);
 const [oldResponse] = await Promise.all([
  legacy.waitForResponse(r=>new URL(r.url()).pathname==='/api/lead.php'&&r.request().method()==='POST'),
  legacy.locator('#submit-btn').click(),
 ]);
 assert.equal(Object.hasOwn(oldResponse.request().postDataJSON(),'lotPrice'),false);
 assert.equal(oldResponse.status(),409);
 assert.equal((await oldResponse.json()).error,'catalog_reload_required');
 await legacy.waitForFunction(()=>document.querySelector('#form-status').textContent.includes('по телефону агентства'));
 assert.doesNotMatch(await legacy.locator('#form-status').innerText(),/Заявка принята|Запрос принят/);
 assert.equal(mails().length,0);
 await legacy.locator('#plans-grid [data-action="calc-here"]').first().click();
 assert.equal(await legacy.evaluate(() => calcDocHtml({}, '').includes('не являются офертой')), true);
 const oldPdf=legacy.waitForEvent('download', {timeout:15000});
 await legacy.locator('#download-calc').click();
 assert.match((await oldPdf).suggestedFilename(), /\.pdf$/);
 assert.equal(mails().length,0);
 await legacy.close();
 console.log('PASS legacy tab: missing lotPrice rejected without sending; existing interface shows agency fallback; old PDF is informational and local');
 reset();const p=await b.newPage({viewport:{width:1440,height:1000}});await maskMap(p);await p.goto(base+'/?form-qa');await stable(p);await p.locator('#cookie-decline').click();
 await p.locator('[data-do=program][data-id="1"]').click()
 await p.locator('.capitalSwitch').click()
 await p.fill('#capital','450000')
 await p.locator('[data-do=offer]').click();await fill(p)
 // Lose the first response after the server accepted it, then retry with the same key.
 await p.route('**/api/lead.php',async route=>{await route.fetch();await route.abort('failed');});
 await p.locator('.checkRequest').click();await p.waitForFunction(()=>document.getElementById('form-status').textContent.includes('Не удалось подтвердить'));
 assert.equal(mails().length,1);await p.unroute('**/api/lead.php');await p.locator('.checkRequest').click();
 await p.waitForFunction(()=>document.getElementById('form-status').textContent === 'Заявка принята');assert.equal(mails().length,1);
 assert.match(mails()[0].body,/Ипотечный расчёт/);
 for(const text of ['Квартира № 6 (лот 22825)','7 117 760 ₽','Собственные средства: 973 552 ₽','маткапитал: 450 000 ₽','Срок: 15 лет','Ставка: 6%','Программа: Семейная ипотека'])assert.ok(mails()[0].body.includes(text),text);
 await p.keyboard.press('Escape');await p.locator('[data-do=lead]').first().click();await fill(p)
 for(const [code,copy] of [[422,'Проверьте'],[429,'Слишком много'],[409,'Повторная отправка'],[500,'Запрос не принят'],[503,'временно недоступен']]){
  await p.route('**/api/lead.php',r=>r.fulfill({status:code,contentType:'application/json',body:'{"ok":false}'}));
  await p.locator('#contactOK').check();await p.locator('.checkRequest').click();await p.waitForFunction(copy=>document.getElementById('form-status').textContent.includes(copy),copy);
  assert.doesNotMatch(await p.locator('#form-status').innerText(),/Заявка принята|Запрос принят/);await p.unroute('**/api/lead.php');
 }
 assert.equal(mails().length,1);
 await p.route('**/api/lead.php',r=>r.fulfill({status:200,contentType:'text/html',body:'<b>untrusted server diagnostic</b>'}));
 await p.locator('#contactOK').check();await p.locator('.checkRequest').click();
 await p.waitForFunction(()=>document.getElementById('form-status').textContent.includes('Не удалось подтвердить'));
 assert.doesNotMatch(await p.locator('#form-status').innerText(),/untrusted server diagnostic|Заявка принята|Запрос принят/);await p.unroute('**/api/lead.php');
 // HTTP envelope/security rejection paths against PHP, without a real mail transport.
 const post=(body,headers={},method='POST')=>fetch(base+'/api/lead.php',{method,headers:{'Content-Type':'application/json','Origin':base,'X-Lead-Request':'1','Idempotency-Key':'a'.repeat(32),...headers},...(method==='GET'?{}:{body})});
 for(const [response,code] of [[await post('{}',{},'GET'),405],[await post('{broken'),400],[await post('x'.repeat(8193)),413],[await post('{}',{'Origin':'https://forged.invalid'}),403],[await post('{}',{'Content-Type':'text/plain'}),415]]){
  assert.equal(response.status,code);assert.match(response.headers.get('cache-control'),/no-store/);assert.equal(response.headers.get('access-control-allow-origin'),null);
 }
 await p.keyboard.press('Escape')
 await p.fill('#rate','7.5')
 await p.locator('[data-do=offer]').click();await fill(p);await p.locator('.checkRequest').click()
 await p.waitForFunction(()=>document.getElementById('form-status').textContent === 'Заявка принята');
 assert.equal(mails().length,2);assert.match(mails()[1].body,/Ставка: 7,5%/);assert.match(mails()[1].body,/Программа: Индивидуальный расчёт/);assert.doesNotMatch(mails()[1].body,/КВАРТИРА/);
 fs.unlinkSync(path.join(temp,'config.php'));
 assert.equal((await (await fetch(base+'/api/form-status.php')).json()).enabled,false);assert.equal((await post('{}',{'Origin':'https://zhk-dom-umorya.ru'})).status,503);
 await p.reload();await p.locator('[data-do=lead]').first().click();await p.getByText(/временно выключен/).waitFor();assert.equal(await p.locator('.checkRequest').isDisabled(),true);assert.match(await p.locator('#form-status').innerText(),/временно выключен/);
 await p.close();const nojs=await b.newContext({javaScriptEnabled:false,viewport:{width:320,height:844}});const n=await nojs.newPage();await n.goto(base);
 assert.equal(await n.locator('#plans-grid .card').count(),28);assert.equal(await n.locator('form').count(),0);
 assert.equal(await n.locator('a[href="tel:+79529568875"]').first().isVisible(),true);await nojs.close();
 console.log('PASS lost response retry, full family/manual calc MIME, 4xx/5xx honesty, missing config, no-JS and no real email');
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1});
