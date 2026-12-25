// Real touch events with normal and reduced motion. Keep cancellation and direction checks independent of animation timing.
const assert=require('node:assert/strict')
const {root,server,browser}=require('./helpers.cjs')
const {execFileSync}=require('node:child_process')
execFileSync(process.execPath,['tests/image-alt.cjs'],{stdio:'inherit'})
;(async()=>{
 const site=await server(root+'/dist'),b=await browser()
 try{
 for(const width of [320,390,768]){
   const p=await b.newPage({viewport:{width,height:844},hasTouch:true,isMobile:true,reducedMotion:width===390?'no-preference':'reduce'})
   p.setDefaultTimeout(5000)
   const errors=[]
   p.on('pageerror',e=>errors.push(e.message))
   const cdp=await p.context().newCDPSession(p)
   const touch=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:x===undefined?[]:[{x,y,id:1}]})
   await p.goto(site.url);await p.click('#cookie-decline')
   const swipe=async (dx,cancel=false)=>{
     const r=await p.locator('.light .viewer').boundingBox()
     const x=r.x+r.width/2,y=r.y+r.height/2
     await touch('touchStart',x,y)
     for(let i=1;i<=6;i++)await touch('touchMove',x+i*dx/6,y)
     if(Math.abs(dx)>50)assert.equal(await p.locator('.light .viewer.dragging').count(),1)
     await touch(cancel?'touchCancel':'touchEnd')
     await p.waitForFunction(()=>document.querySelectorAll('.light .viewer .active').length===1)
   }
   for(const action of ['gallery','roomphoto','build','largePlan']){
     if(action==='largePlan')await p.locator('.lotbutton').first().click()
     await p.locator('[data-do='+action+']').first().click()
     const position=()=>p.locator('.light .controls span').textContent()
     const first=await position()
     await swipe(-120,true);assert.equal(await position(),first)
     await swipe(-120);assert.notEqual(await position(),first)
     await swipe(120);assert.equal(await position(),first)
     await p.keyboard.press('Escape')
   }
   await p.click('[data-do=incl]');await p.locator('[data-do=viewroom]').nth(2).click()
   await p.locator('[data-do=selectroom][data-id="2"][aria-pressed=true]').waitFor()
   await p.click('#faq summary')
   assert.equal(await p.locator('#faq details[open]').count(),1)
   assert.deepEqual(errors,[])
   await cdp.detach();await p.close();console.log('PASS touch and cancel, rooms, FAQ',width)
 }
 }finally{await b.close();await site.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
