const {server,browser,root}=require('./helpers.cjs')
const assert=require('node:assert/strict')
const path=require('node:path')
const alt=require('../data/image-alt.json')
const {construction}=require('../data/media.json')
const descriptions=Object.values(alt)
assert.equal(descriptions.length,new Set(descriptions).size)
for(const m of construction)for(const i of m.images){
 const t=alt[i.src]
 assert.ok(t.includes('ЖК «Дом у моря»')&&t.includes(m.title.toLowerCase()),i.src)
 assert.doesNotMatch(t,/фото\s*\d|undefined|NaN/i)
}
;(async()=>{
 const site=await server(path.join(root,'dist')),b=await browser()
 try{
 const p=await b.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'})
 p.setDefaultTimeout(4000)
 const failures=[],seen=new Set()
 p.on('response',r=>{if(r.status()>=400)failures.push(r.url())})
 p.on('pageerror',e=>failures.push(e.message))
 const act=(action,n)=>p.locator('[data-do='+action+']'+(n===undefined?'':'[data-id="'+n+'"]')).first().evaluate(e=>e.click())
 const check=async selector=>{
   const el=p.locator(selector).first()
   const [src,text]=await el.evaluate(async i=>{i.loading='eager';await i.decode();return [i.getAttribute('src'),i.getAttribute('alt')]})
   const key=src.replace('-640.webp','-1000.webp')
   assert.ok(alt[key],key);assert.equal(text,alt[key],src);seen.add(key)
 }
 await p.goto(site.url);await p.click('#cookie-decline')
 for(const sel of ['.archimg img','.shore img','.rentArt img','.last img'])await check(sel)
 for(let i=0;i<5;i++){await check('.heroTrack .active img');await act('scene',1)}
 for(const [name,count,selector,open] of [['angle',8,'.folioTrack','gallery'],['selectroom',4,'.roomTrack','roomphoto']]){
   for(let i=0;i<count;i++){
     await act(name,i);await check(selector+' .active img')
     await act(open);await check('dialog.light .active img');await p.keyboard.press('Escape')
   }
 }
 for(const [j,m] of construction.entries()){
   await act('time',j)
   for(const [k,item] of m.images.entries()){
     await act('thumb',k)
     await check('.report .viewer img');await check('.thumbnails .active img')
     assert.equal(await p.getAttribute('.report .viewer img','alt'),alt[item.src])
     await act('build');await check('dialog.light .active img');await p.keyboard.press('Escape')
   }
 }
 for(const action of ['menu','lead']){
   await act(action);assert.equal(await p.getAttribute('dialog[open] img','alt'),'');await p.keyboard.press('Escape')
 }
 assert.equal(seen.size,descriptions.length)
 for(const file of ['index.html','privacy.html','consent-personal-data.html','consent-analytics.html']){
   await p.goto(site.url+'/'+file)
   assert.equal(await p.locator('img:not([alt])').count(),0)
 }
 assert.deepEqual(failures,[])
 console.log('PASS',seen.size,'distinct scene descriptions including 40 construction views, thumbnails and fullscreen')
 }finally{await b.close();await site.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
