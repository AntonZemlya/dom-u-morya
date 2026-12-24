// Exercise the packaged Cinema UI and all RPM plan types, including dynamically replaced images.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {PDFDocument}=require('pdf-lib')
const {root,server,browser}=require('./helpers.cjs')
const lots=require('../data/apartments.json')
const M=require('../content-model.js')
const source=process.argv.includes('--root')?path.resolve(process.argv[process.argv.indexOf('--root')+1]):root
function verify(alt,f){
 for(const part of ['ЖК «Дом у моря»','№ '+f.number+',',f.floor+'-й этаж',String(f.area_m2).replace('.',',')+' м²',f.bedrooms?'квартира с '+f.bedrooms:'студия'])assert.ok(alt.includes(part),alt+' lacks '+part)
}
;(async()=>{
 const site=await server(source),b=await browser()
 try{
 for(const width of [1440,768,390,320]){
   const p=await b.newPage({viewport:{width,height:900},reducedMotion:'reduce'})
   p.setDefaultTimeout(5000)
   const errors=[]
   p.on('pageerror',e=>errors.push(e.message))
   p.on('response',r=>{if(r.status()>=400)errors.push(r.url())})
   await p.goto(site.url+'/#plans')
   await p.click('#cookie-decline')
   const act=async (action,n)=>p.locator('[data-do='+action+']'+(n===undefined?'':'[data-id="'+n+'"]')).first().evaluate(e=>e.click())
   for(const bedrooms of [0,1,2,3]){
     await act('filter',bedrooms)
     while(await p.locator('[data-do=more]').count())await act('more')
     const cards=await p.locator('.lot').evaluateAll(nodes=>nodes.map(el=>[el.dataset.lotId,el.querySelector('img').alt]))
     assert.deepEqual(cards.map(c=>c[0]).sort(),lots.filter(f=>f.bedrooms===bedrooms).map(f=>f.id).sort())
     for(const [id,alt] of cards){
       const f=lots.find(l=>l.id===id)
       verify(alt,f)
       if(width!==390)continue
       await act('flat',f.number)
       verify(await p.getAttribute('.chosen img','alt'),f)
       for(const [i,plan] of f.plans.entries()){
         await act('drawing',i)
         const img=p.locator('.drawing .viewer img')
         assert.equal(await img.getAttribute('src'),plan.local_path)
         const text=await img.getAttribute('alt')
         verify(text,f);assert.equal(text,M.planAlt(f,plan.type))
         await act('largePlan')
         assert.equal(await p.getAttribute('.light .active img','alt'),text)
         await act('backplan')
       }
       await p.keyboard.press('Escape')
     }
   }
   await act('reset');await act('toggleFilters');await p.selectOption('#budget','8')
   await p.selectOption('#level','15');assert.equal(await p.locator('.lot').count(),0)
   await act('reset');await act('mortgage',6)
   for(const mode of [0,1,2]){
     await act('program',mode)
     const [download]=await Promise.all([p.waitForEvent('download'),act('pdf')])
     assert.match(download.suggestedFilename(),/6\.pdf$/)
     const doc=await PDFDocument.load(fs.readFileSync(await download.path()))
     assert.equal(doc.getPageCount(),1)
   }
   assert.deepEqual(errors,[])
   await p.close()
   console.log('PASS categories, filters, plan descriptions and PDFs',width)
 }
 }finally{await b.close();await site.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
