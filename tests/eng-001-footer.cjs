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
     const text=await footer.textContent()
     for(const part of ['Агентство недвижимости «Яра»','Застройщик ЖК — ГК «Садовое кольцо».','Информация не является публичной офертой'])assert.ok(text.includes(part),part)
     assert.doesNotMatch(text,/Саврасова|ОГРНИП|ИНН/)
     for(const selector of ['a[href="tel:+79529568875"]','a[href="mailto:info@anyara.ru"]','a[href="privacy.html"]','[data-privacy-settings]']){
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
       await p.locator('footer img').evaluate(i=>i.decode())
       assert.ok((await p.textContent('main')).includes('366210396814'))
     }
   }
   console.log('PASS footer and legal details',width);await p.close()
 }
 }finally{await b.close();await site.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
