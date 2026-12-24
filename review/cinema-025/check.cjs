const fs=require('fs'),vm=require('vm'),assert=require('assert/strict')
process.chdir(__dirname+'/dist')
const read=n=>fs.readFileSync(n,'utf8')
const doc={querySelector(){return doc},addEventListener(){},body:{}}
const ctx={document:doc,window:{},addEventListener(){},matchMedia:()=>({matches:false})}
const run=s=>vm.runInNewContext(s,ctx)
for(const name of ['data','stories','main'])run(read(name+'.js').replace(/^init\(\)$/m,''))
const html=read('index.html'), graph=JSON.parse(html.match(/<script type="application\/ld\+json">(.+?)<\/script>/)[1])['@graph']
const flats=run('flats'),offers=graph[4].offers
assert.equal(flats.length,22)
assert.equal(graph[5].numberOfItems,22)
assert.equal(offers.length,22)
assert.equal(new Set(offers.map(o=>o['@id'])).size,22)
assert.equal(new Set(graph[5].itemListElement.map(i=>i['@id'])).size,22)
for(const f of flats){
 const a=graph.find(a=>a.identifier===f.id),o=offers.find(o=>o.itemOffered['@id']===a['@id'])
 assert(graph[5].itemListElement.some(i=>i['@id']===a['@id']))
 assert.equal(a.floorSize.value,f.area_m2);assert.equal(a.floorLevel,String(f.floor));assert.equal(a.numberOfBedrooms,f.bedrooms)
 assert.equal(o.price,f.price_rub);assert.equal(o.availability,'https://schema.org/'+f.developer_availability)
 for(const p of f.plans)assert(fs.existsSync(p.local_path),p.local_path)
 assert(fs.existsSync(run('cleanPlan(flats.find(x=>x.id==="'+f.id+'"))')))
}
assert.equal((html.match(/<h1\b/g)||[]).length,1)
for(const [,file] of html.matchAll(/(?:src|href)="([^"#?]+)(?:\?[^"]*)?"/g))if(!file.includes(':'))assert(fs.existsSync(file),file)
for(const [,id] of html.matchAll(/href="#([^"]+)"/g))assert(html.includes('id="'+id+'"'),id)
for(const m of [0,1,2])for(const x of [0,400000,0]){
 run('method='+m+';capital='+x+';capOpen=true')
 assert.equal(run('receipt().includes("Маткапитал")'),x>0&&m!==2)
 if(!x)assert(!run('pricing()').match(/id="capital"[^>]+value="0"/))
}
console.log("22 apartments, offers, references, assets and calculator checks passed")
assert.equal(run('rubles(2345678)'), '2\u00a0345\u00a0678')
assert.equal(run('cashDigits(rubles(678901))'), '678901')
assert.equal(run('method=0; auto=false; own=2345678; capital=678901; financial().loan'), run('selected.price_rub')-2345678-678901)
assert.equal(run('pricing().includes(rubles(own)) && pricing().includes(rubles(capital))'),true)
console.log('Grouped ruble inputs and loan amount passed')
