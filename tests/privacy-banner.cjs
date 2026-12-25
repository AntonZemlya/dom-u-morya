// Responsive consent UI checks; all traffic stays on loopback, analytics stays OFF.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {root,server,browser,stable,maskMap}=require('./helpers.cjs');
const source=process.argv.includes('--root')?path.resolve(process.argv[process.argv.indexOf('--root')+1]):root;
const pages=['/','/privacy.html','/consent-personal-data.html','/consent-analytics.html'];
const key='domUMorya_analyticsConsent_v1',limits={320:228,390:170,440:170,768:112,1440:100};
const out=process.env.QA_OUTPUT_DIR;
const footerGeometry=page=>page.locator('footer').evaluate(footer=>{
 const rect=footer.getBoundingClientRect();
 return {top:rect.top+scrollY,height:rect.height,pageHeight:document.documentElement.scrollHeight};
});
const overlaps=(a,b)=>a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y;
(async()=>{const site=await server(source),b=await browser(),results=[];try{
 for(const mode of ['production','preview'])for(const width of [320,390,440,768,1440]){
  const context=await b.newContext({viewport:{width,height:width<500?844:1000},reducedMotion:'reduce'}),p=await context.newPage(),errors=[],external=[];
  p.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.origin!==site.url){external.push(url.origin);return route.abort();}
   // Exercise both approval gates while keeping all browser requests local.
   if(mode==='production'&&url.pathname==='/privacy/config.js')return route.fulfill({contentType:'text/javascript',body:fs.readFileSync(source+'/privacy/config.js','utf8').replace("['zhk-dom-umorya.ru']",JSON.stringify([url.hostname])).replace('https://zhk-dom-umorya.ru',site.url)});
   return route.continue();
  });await maskMap(p);
  for(const documentPath of pages){
   const ui=p.locator('#cookie-banner'),details=ui.getByRole('link',{name:'Подробнее об аналитике',exact:true});
   const accept=ui.getByRole('button',{name:'Разрешить',exact:true});
   const decline=ui.getByRole('button',{name:'Отклонить',exact:true});
   const icon=ui.locator('.privacy-banner-icon');
   assert.equal((await p.goto(site.url+documentPath)).status(),200);await stable(p);await ui.waitFor();
   assert.equal(await ui.getByRole('heading',{name:'Аналитика',exact:true}).count(),1);
   assert.equal((await ui.locator('p').innerText()).replace(/\s+/g,' '),'Разрешить Яндекс Метрике вести статистику посещений? Подробнее об аналитике.');
   assert.equal(await icon.getAttribute('alt'),'');
   await icon.evaluate(img=>img.decode());
   assert.equal(await ui.getByRole('button').count(),2);
   assert.equal(await ui.getByRole('link').count(),1);
   assert.equal(await details.getAttribute('href'),'/consent-analytics.html');
   assert.equal(await ui.locator('[data-privacy-settings],.privacy-banner-note').count(),0);
   assert.doesNotMatch(await ui.innerText(),/Условия согласия|Настроить|Внешняя аналитика отключена/);
   await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   await p.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
   if(out&&documentPath==='/'&&mode==='preview'){
    await ui.screenshot({path:path.join(out,`banner-${width}.png`)});
    await p.screenshot({path:path.join(out,`page-${width}.png`)});
   }
   await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const banner=await ui.boundingBox();
   assert.ok(banner.height<=limits[width],`${mode} ${width} ${documentPath}: compact height ${banner.height}`);
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   assert.equal(await ui.evaluate(e=>e.scrollWidth>e.clientWidth||e.scrollHeight>e.clientHeight),false);
   const controls=[];
   for(const target of [accept,decline,details]){
    const box=await target.boundingBox();controls.push(box);
    assert.ok(box.x>=banner.x&&box.x+box.width<=banner.x+banner.width+.1&&box.y>=banner.y&&box.y+box.height<=banner.y+banner.height+.1,'control is fully contained');
   }
   assert.ok(controls.slice(0,2).every(box=>box.height>=44&&box.width>=44),'both choices have full hit areas');
   for(let i=0;i<controls.length;i++)for(let j=i+1;j<controls.length;j++)assert.equal(overlaps(controls[i],controls[j]),false,'no overlapping controls');
   const [grant,refuse]=controls,copy=await ui.locator('.privacy-banner-copy').boundingBox(),symbol=await icon.boundingBox();
   assert.ok(symbol.x+symbol.width<=copy.x,'icon is to the left of the copy');
   assert.ok(Math.abs(grant.height-refuse.height)<1,'choices have equally tall hit areas');
   assert.ok(Math.abs(grant.y-refuse.y)<1,'choices share one row');
   if(width>=768)assert.ok(copy.x+copy.width<=grant.x,'desktop/tablet horizontal layout');
   else assert.ok(copy.y+copy.height<=grant.y,'mobile choices follow the copy');
   assert.ok(await decline.evaluate(e=>{const style=getComputedStyle(e);return style.borderTopWidth==='1px'&&style.textDecorationLine==='none';}));
   const footer=p.locator('footer');
   const activeGeometry=await footerGeometry(p);
   assert.ok(!overlaps(await footer.locator('[data-privacy-settings]').boundingBox(),banner),'settings remain clickable');
   assert.ok(await ui.evaluate(el=>{
    const bounds=el.getBoundingClientRect();
    return getComputedStyle(el).position==='fixed'&&el.contains(document.elementFromPoint(bounds.x+bounds.width/2,bounds.y+bounds.height/2));
   }),'banner is fixed above the content it overlaps');
   const up=p.locator('.upsea');
   if(await up.count()&&await up.evaluate(e=>e.classList.contains('visible'))){
    assert.equal(overlaps(await up.boundingBox(),banner),false,'scroll-to-top above banner');
   }
   // Reading the terms, scrolling, opening and closing settings must never consent.
   assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),null);
   await details.focus();
   for(const choice of [accept,decline]){
    await p.keyboard.press('Tab');
    assert.ok(await choice.evaluate(e=>e===document.activeElement&&getComputedStyle(e).outlineStyle==='solid'),'keyboard focus is visible on both choices');
   }
   const configure=footer.getByRole('button',{name:'Настройки аналитики'});await configure.focus();
   const scrollY=await p.evaluate(()=>window.scrollY);await p.keyboard.press('Enter');assert.equal(await p.locator('#privacy-settings').isVisible(),true);
   assert.equal(await p.locator('[data-privacy-save]').getAttribute('aria-pressed'),'false');assert.equal(await p.locator('#cookie-banner').isVisible(),false);
   const panel=p.locator('#privacy-settings');
   assert.deepEqual(await panel.locator('.privacy-actions button').allTextContents(),['Разрешить','Отклонить']);
   assert.equal(await panel.locator('#privacy-title').innerText(),'Настройки аналитики');
   assert.equal(await panel.locator(':scope > svg').count(),1);
   assert.ok(await panel.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return Math.abs(r.x+r.width/2-innerWidth/2)<2 && Math.abs(r.y+r.height/2-innerHeight/2)<2 &&
     r.width<=475 && el.scrollWidth<=el.clientWidth && el.scrollHeight<=el.clientHeight;
   }));
   assert.deepEqual(await footerGeometry(p),activeGeometry,'hiding the banner keeps the footer and page size fixed');
   await p.keyboard.press('Shift+Tab');assert.equal(await p.locator('#privacy-settings [data-privacy-deny]').evaluate(e=>e===document.activeElement),true);await p.keyboard.press('Tab');assert.equal(await p.locator('.privacy-close').evaluate(e=>e===document.activeElement),true);
   await p.keyboard.press('Escape');assert.equal(await configure.evaluate(e=>e===document.activeElement),true);assert.ok(Math.abs(await p.evaluate(()=>window.scrollY)-scrollY)<2,'settings preserve scroll position');
   assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),null);
   if(documentPath==='/'){
    results.push({mode,width,height:banner.height,overflow:false,footerStable:true,keyboard:true});
    await Promise.all([p.waitForURL(site.url+'/consent-analytics.html'),details.press('Enter')]);
    await p.getByRole('heading',{name:'Согласие на необязательную аналитику',level:1}).waitFor();
    assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),null);
   }
  }
  if(mode==='preview'){
   const activeGeometry=await footerGeometry(p);
   await p.locator('#cookie-decline').press('Enter');assert.equal(await p.locator('#cookie-banner').isVisible(),false);
   const panel=p.locator('#privacy-settings');
   assert.deepEqual(await footerGeometry(p),activeGeometry,'refusing analytics does not resize the footer or page');
   await p.reload();await stable(p);assert.equal(await p.locator('#cookie-banner').isVisible(),false);assert.equal(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)).choice,key),'denied');
   await p.locator('footer [data-privacy-settings]').click();
   assert.ok(await panel.evaluate(el=>el.offsetHeight>0 && el.scrollWidth<=el.clientWidth && el.scrollHeight<=el.clientHeight));
   await p.locator('[data-privacy-save]').click();assert.equal(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)).choice,key),'granted');
   await p.locator('footer [data-privacy-settings]').click();await p.locator('[data-privacy-deny]').click();assert.equal(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)).choice,key),'withdrawn');
   await p.evaluate(k=>localStorage.removeItem(k),key);await p.reload();await p.locator('#cookie-accept').press('Enter');await p.reload();await stable(p);assert.equal(await p.locator('#cookie-banner').isVisible(),false);assert.equal(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)).choice,key),'granted');
  }
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await context.close();console.log(`PASS banner ${mode} ${width}: four pages, compact, no overflow/overlap, keyboard${mode==='preview'?', consent/reload/withdraw':''}`);
 }
 // Rotation/viewport changes reposition the back-to-top button without choosing consent.
 const p=await b.newPage({viewport:{width:1440,height:900}});await maskMap(p);await p.goto(site.url);await stable(p);
 for(const width of [320,390,440,768,1440]){
  await p.setViewportSize({width,height:900});
  await p.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight/2));
  await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const up=p.locator('.upsea');await up.waitFor();
  const button=await up.boundingBox(),banner=await p.locator('#cookie-banner').boundingBox();
  assert.ok(button.y+button.height<=banner.y,'scroll-to-top stays above the banner after a resize');
  assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),null);
 }
 await p.setViewportSize({width:320,height:240});await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));await p.locator('#cookie-decline').click();assert.equal(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)).choice,key),'denied');await p.close();
 fs.mkdirSync(path.join(root,'.test-output/analytics-banner'),{recursive:true});fs.writeFileSync(path.join(root,'.test-output/analytics-banner/checks.json'),JSON.stringify(results,null,2)+'\n');
 console.log('PASS resize and short viewport; all analytics traffic blocked before consent');
}finally{await b.close();await site.close()}})().catch(e=>{console.error(e);process.exitCode=1});
