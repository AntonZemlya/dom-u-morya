const {server,browser,root}=require('./helpers.cjs')
const assert=require('node:assert/strict')
;(async()=>{
 const s=await server(root+'/dist'),b=await browser()
 try{
 for(const [width,height] of [[320,640],[390,844],[844,390],[768,1024],[1440,900],[2560,1440]]){
   const p=await b.newPage({viewport:{width,height},reducedMotion:'reduce'})
   p.setDefaultTimeout(4500)
   await p.goto(s.url);await p.click('#cookie-decline')
   for(const action of ['gallery','build','roomphoto','largePlan']){
     if(action==='largePlan')await p.locator('.lotbutton').first().click()
     await p.locator('[data-do='+action+']').first().click()
     const frame=p.locator('.light .active img')
     await frame.evaluate(i=>i.decode())
     const original=await frame.getAttribute('src')
     const controls=p.locator('.light [data-do=light]')
     assert.equal(await controls.count(),2)
     for(const btn of await controls.all()){
       assert.ok(await btn.getAttribute('aria-label'))
       const r=await btn.boundingBox()
       assert.ok(r.width>=36&&r.height>=36&&r.x>=0&&r.x+r.width<=width+1,JSON.stringify(r))
     }
     await controls.last().click()
     assert.notEqual(await frame.getAttribute('src'),original)
     await p.keyboard.press('ArrowLeft')
     assert.equal(await frame.getAttribute('src'),original)
     await controls.first().click()
     assert.notEqual(await frame.getAttribute('src'),original)
     await p.keyboard.press('ArrowRight')
     assert.equal(await frame.getAttribute('src'),original)
     await p.keyboard.press('Tab')
     assert.ok(await p.evaluate(()=>document.activeElement.closest('dialog')!==null))
     await p.keyboard.press('Escape')
     assert.equal(await p.locator('dialog[open]').count(),0)
   }
   await p.close();console.log('PASS lightbox controls',width,height)
 }
 }finally{await b.close();await s.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
