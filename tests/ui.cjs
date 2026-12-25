const {browser,server}=require('./helpers.cjs')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const output='.test-output/cinema'
fs.mkdirSync(output,{recursive:true})
;(async()=>{
 const b=await browser(),s=await server(process.argv.includes('--root')?require('node:path').resolve(process.argv[process.argv.indexOf('--root')+1]):process.cwd())
 try{
 const p=await b.newPage({reducedMotion:'reduce',hasTouch:true})
 p.setDefaultTimeout(4500)
 const errors=[],posts=[]
 let omit=[]
 p.on('pageerror',e=>errors.push(e.message))
 await p.addInitScript(()=>{
   let cb
   window.smartCaptcha={render(node,opts){cb=opts.callback;return 1},subscribe(){},execute(){cb('synthetic')},destroy(){}}
 })
 await p.route('**/*',async r=>{
   const req=r.request(),url=new URL(req.url())
   if(url.origin!==s.url)return r.abort()
   if(url.pathname==='/api/form-status.php')return r.fulfill({json:{enabled:true,consentVersion:'2026-12-16',captchaRequired:true,siteKey:'fixture'}})
   if(url.pathname==='/api/lead.php'){
     posts.push([req.headers()['idempotency-key'],req.postDataJSON()])
     return r.fulfill(posts.length===1?{status:503,json:{ok:false}}:{status:202,json:{ok:true,id:'20261224-0123456789abcdef'}})
   }
   if(url.pathname==='/'&&omit.length){
     const html=fs.readFileSync('dist/index.html','utf8').replace(/(<script id="site-data"[^>]+>)(.*?)<\/script>/,(_,start,json)=>{
       const d=JSON.parse(json);d.apartments=d.apartments.filter(f=>!omit.includes(f.number)&&omit[0]!=='all')
       return start+JSON.stringify(d)+'</script>'
     })
     return r.fulfill({contentType:'text/html',body:html})
   }
   return r.continue()
 })
 const click=q=>p.locator(q).first().click(),shot=name=>p.screenshot({path:output+'/'+name+'.png'})
 await p.goto(s.url)
 await click('#cookie-decline')
 for(const [width,height] of [[320,640],[360,800],[390,844],[430,932],[740,1000],[768,1024],[820,1180],[900,1440],[980,1080],[1024,1366],[1280,720],[1440,900],[1600,1200],[1920,1080],[2560,1440],[3440,1440],[3840,2160],[5120,1440],[844,390],[390,1100]]){
   await p.setViewportSize({width,height})
   await p.evaluate(()=>document.fonts.ready)
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width)
   assert.equal(await p.evaluate(()=>getComputedStyle(document.body).margin),'0px')
   if([390,1440].includes(width)&&height!==1100)await shot('cover-'+width)
 }
 console.log('PASS 20 viewports')
 await p.setViewportSize({width:390,height:844})
 for(const id of ['about','gallery','finish','place','plans','pricing','progress','contacts']){
   await p.goto(s.url+'/?section='+id+'#'+id)
   await p.evaluate(()=>document.fonts.ready)
   await p.waitForTimeout(150)
   const top=await p.locator('#'+id).evaluate(e=>e.getBoundingClientRect().top)
   assert.ok(top>=-10&&top<160,id+' '+top)
   await shot(id)
 }
 const swipe=async selector=>{
   const el=p.locator(selector).first()
   await el.evaluate(e=>e.scrollIntoView({block:'center'}))
   const {x,y,width,height}=await el.boundingBox()
   await p.mouse.move(x+width*.8,y+height*.45);await p.mouse.down()
   await p.mouse.move(x+width*.2,y+height*.45,{steps:12});await p.mouse.up()
 }
 await swipe('#gallery .viewer')
 await p.locator('[data-do=angle][data-id="1"][aria-pressed=true]').waitFor()
 await click('[data-do=gallery]');await swipe('.light .viewer')
 await p.locator('.light .controls span').filter({hasText:'03 /'}).waitFor()
 await p.keyboard.press('Escape')
 await click('[data-do=selectroom][data-id="1"]')
 await p.locator('[data-do=selectroom][data-id="1"][aria-pressed=true]').waitFor()
 await click('.menu');await shot('menu');await p.keyboard.press('Escape')
 await click('[data-do=compare]');await shot('compare');await p.keyboard.press('Escape')
 await click('[data-do=fav]');await click('[data-do=saved]');assert.equal(await p.locator('.lotbutton').count(),1)
 await click('.lotbutton');await shot('flat');await click('dialog [data-do=mortgage]')
 await click('.capitalSwitch')
 await p.fill('#capital','450000')
 assert.equal(await p.inputValue('#capital'),'450 000')
 await p.fill('#own','1600000')
 assert.equal(await p.inputValue('#own'),'1 600 000')
 await p.locator('#own').evaluate(el=>el.setSelectionRange(2,2))
 await p.keyboard.press('Backspace')
 assert.equal(await p.inputValue('#own'),'600 000')
 await p.locator('#own').evaluate(el=>{
   el.select()
   const clipboardData=new DataTransfer()
   clipboardData.setData('text/plain','1 600 000 ₽')
   el.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}))
 })
 assert.equal(await p.inputValue('#own'),'1 600 000')
 assert.equal(await p.locator('#own').evaluate(el=>el.selectionStart),9)
 await p.focus('#enablecapital');await p.keyboard.press('Space');assert.equal(await p.inputValue('#capital'),'')
 await click('[data-do=autofill]')
 await p.focus('#contribution');await p.keyboard.press('ArrowRight')
 await p.fill('#rate','5')
 const payment=Number((await p.textContent('#monthly')).replace(/\D/g,''))
 const cost=Number((await p.textContent('.chosen h3')).replace(/\D/g,''))
 const own=Number((await p.inputValue('#own')).replace(/\D/g,''))
 assert.equal(payment,Math.round((cost-own)*(.05/12)/(1-(1+.05/12)**-360)))
 await click('[data-do=offer]')
 await p.fill('#contactName','Тест');await p.fill('#contactPhone','70000000000');await p.check('#contactOK')
 await shot('form')
 await click('.checkRequest');await click('.checkRequest')
 await p.getByText('Заявка принята').waitFor()
 assert.equal(posts.length,2);assert.deepEqual(posts[0],posts[1])
 const payload=posts[1][1]
 assert.equal(payload.captchaToken,'synthetic');assert.equal(payload.calculation.rate,5);assert.equal(payload.calculation.capital,0)
 assert.equal(payload.lotPrice,payload.calculation.price)
 console.log('PASS anchors, menu, pair, favorites, calculator, captcha and retry')
 for(const [button,kind] of [['lead','general'],['remoteLead','remote'],['rentalLead','rental'],['askFlat','plan']]){
   await p.keyboard.press('Escape')
   await click('[data-do='+button+']')
   await p.fill('#contactName','Тест');await p.fill('#contactPhone','70000000000');await p.check('#contactOK')
   await click('.checkRequest');await p.getByText('Заявка принята').waitFor()
   assert.equal(posts.at(-1)[1].requestKind,kind)
 }
 for(omit of [[87],[210],['all']]){
   await p.goto(s.url+'/?omit='+omit+'#plans')
   assert.equal(await p.isVisible('[data-do=compare]'),false)
   assert.equal(await p.locator('.lotbutton').count(),omit[0]==='all'?0:6)
 }
 assert.deepEqual(errors,[])
 console.log('PASS missing pair and empty catalog')
 } finally{await b.close();await s.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
