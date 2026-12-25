// Footer content is shared, but Cinema uses its approved navigation and wordmark.
const assert=require('node:assert/strict'),path=require('node:path')
const {root,server,browser,stable}=require('./helpers.cjs')
;(async()=>{
 const site=await server(path.join(root,'dist')),b=await browser()
 try{
 for(const width of [1440,768,640,390,320]){
   const p=await b.newPage({viewport:{width,height:900}})
   p.setDefaultTimeout(4000)
   for(const file of ['index.html','privacy.html','consent-personal-data.html','consent-analytics.html']){
     await p.goto(site.url+'/'+file);await stable(p)
     if(await p.isVisible('#cookie-decline'))await p.click('#cookie-decline')
     const footer=p.locator('footer')
     if(file==='index.html'){
       await p.evaluate(()=>scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'}))
       const up=p.locator('.upsea.visible')
       await up.waitFor()
       const box=await up.boundingBox()
       assert.ok(box.y+box.height<=900 && box.y>=0)
       for(const link of await footer.locator('a,button').all()){
         const rect=await link.boundingBox()
         if(rect)assert.ok(rect.x+rect.width<=box.x,'clear return lane at '+width)
       }
       await up.click()
       await p.waitForFunction(()=>scrollY<2)
     }
     const text=await footer.textContent()
     for(const part of ['© 2026 ЖК «Дом у моря»','Информация не является публичной офертой'])assert.ok(text.includes(part),part)
     assert.doesNotMatch(text,/Агентство недвижимости|Застройщик ЖК|Саврасова|ОГРНИП|ИНН/)
     for(const selector of ['a[href="tel:+79529568875"]','a[href="mailto:info@anyara.ru"]',...(file==='index.html'?['a[href="privacy.html"]']:[]),'[data-privacy-settings]']){
       const el=footer.locator(selector)
       assert.equal(await el.count(),1)
       assert.ok(await el.isVisible())
       const box=await el.boundingBox()
       assert.ok(box.x>=-1&&box.x+box.width<=width+1,file+' '+width+' '+selector)
     }
     assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width)
     await footer.locator('[data-privacy-settings]').click()
     await p.locator('#privacy-settings').waitFor()
     await p.keyboard.press('Escape')
     if(file==='index.html')assert.equal(await footer.locator('.brand').innerHTML(),await p.locator('header .brand').innerHTML())
     else {
       assert.equal(await p.locator('header .brand .seaMark').count(),1)
       assert.deepEqual(await p.locator('header a').allTextContents().then(a=>a.slice(1)),['На главную'])
       assert.equal(await p.locator('header .header-cta').getAttribute('href'),'/')
       assert.equal(await footer.locator('img').count(),0)
       assert.ok((await p.locator('.legal-intro').boundingBox()).height<400)
       assert.ok((await p.textContent('main')).includes('366210396814'))
     }
   }
   console.log('PASS footer and legal details',width);await p.close()
 }
 // Run without stable(), which disables the very animations under test.
 for(const width of [390,820,1440,1920,3440,5120]){
   const p=await b.newPage({viewport:{width,height:960},reducedMotion:'no-preference'})
   p.setDefaultTimeout(3400)
   await p.route('**/*',r=>r.request().url().startsWith(site.url)?r.continue():r.abort())
   await p.goto(site.url+'/');if(await p.isVisible('#cookie-decline'))await p.click('#cookie-decline')
   await p.evaluate(()=>window.scrollTo({top:980,behavior:'instant'}));await p.waitForFunction(()=>window.scrollY>900)
   await p.evaluate(()=>Promise.all(document.querySelector('header').getAnimations({subtree:true}).filter(a=>a instanceof CSSTransition).map(a=>a.finished.catch(()=>{}))))
   const gaps=await p.evaluate(()=>{let h=document.querySelector('header').getBoundingClientRect(),l=document.querySelector('header .brand').getBoundingClientRect();return [l.top-h.top,h.bottom-l.bottom,document.documentElement.scrollWidth]})
   console.log("Header clearance",width,gaps)
   assert.equal(gaps[2],width);assert.ok(Math.min(...gaps.slice(0,2))>=9)
   if([390,1920].includes(width)){
   for(const selector of ['header .menu','header [data-do=lead]','[data-do=compare]','[data-privacy-settings]']){
   const btn=p.locator(selector).first()
   await btn.click()
   const x=p.locator('dialog[open] :is(button.close,button.privacy-close)')
   await x.waitFor()
   const styles=await x.evaluate(el=>[getComputedStyle(el).outlineStyle,...['circle','path'].map(t=>getComputedStyle(el.querySelector(t)).animationName)])

   assert.deepEqual(styles,['none','seaOrbit','drawSeaX'])
   if(selector==='[data-privacy-settings]'){
       const panel=p.locator('#privacy-settings')
       await panel.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
       const before=await panel.boundingBox()
       await x.hover()
       await panel.evaluate(async el=>{
         const start=performance.now()
         do{
           await new Promise(requestAnimationFrame)
           if(el.scrollWidth>el.clientWidth||el.scrollHeight>el.clientHeight)throw Error('Settings overflow on hover')
         }while(performance.now()-start<650)
       })
       assert.deepEqual(await panel.boundingBox(),before)
     }
     await p.keyboard.press('Escape');await x.waitFor({state:'hidden'})
   assert.equal(await btn.evaluate(e=>getComputedStyle(e).outlineStyle),'none')
   await btn.click();await x.click();await x.waitFor({state:'hidden'})
   assert.equal(await btn.evaluate(e=>getComputedStyle(e).outlineStyle),'none')
   }
   await p.click('[data-do=dest][data-id="1"]')
   assert.equal(await p.evaluate(()=>getComputedStyle(document.activeElement).outlineStyle),'none')
   await p.keyboard.press('Tab');assert.notEqual(await p.evaluate(()=>getComputedStyle(document.activeElement).outlineStyle),'none')
   }
   await p.close()
   }

 }finally{await b.close();await site.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
