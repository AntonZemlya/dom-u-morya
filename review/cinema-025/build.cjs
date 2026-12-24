const fs=require('node:fs'),vm=require('node:vm')
process.chdir(__dirname+'/dist')
const read=f=>fs.readFileSync(f,'utf8')
const stub={addEventListener(){},querySelector(){return stub},body:{}}
const ctx={document:stub,addEventListener(){},window:{},matchMedia:()=>({matches:false}),console}
const run=js=>vm.runInNewContext(js,ctx)
for(const name of ['data','stories','main'])run(read(name+'.js').replace(/^init\(\)$/m,''))
const flat=run('flats'),rendered=run('header()+cover()+order().map(id=>`<section id="${id}">${sections[id]()}</section>`).join("")')
const root='https://zhk-dom-umorya.ru/',ref=k=>({'@id':root+'#'+k})
const title='ЖК «Дом у моря» в Мариуполе — квартиры, цены и планировки'
const description='ЖК «Дом у моря» в Мариуполе — квартиры на первой линии у Азовского моря. Смотрите планировки, цены и фото стройки, рассчитайте ипотеку 2%. Консультация агентства.'
const social='Сравните площади и планировки квартир с чистовой отделкой. Посмотрите проектные рендеры и фотографии со стройки.'
const image=root+'assets/og-project.jpg?v=social-og-002-v2',alt='ЖК «Дом у моря» в Мариуполе. Художественная ИИ-иллюстрация дома у моря. Квартиры · Планировки · Цены. Первая береговая линия, чистовая отделка, 18 этажей, один корпус.'
const item=(type,id,fields)=>({'@type':type,...ref(id),...fields})
const name='ЖК «Дом у моря»',publisher=ref('operator'),inLanguage='ru'
const schema={'@context':'https://schema.org','@graph':[
item('Organization','operator',{name:'ИП Саврасова Елена Анатольевна',taxID:'366210396814',identifier:{'@type':'PropertyValue',propertyID:'ОГРНИП',value:'318366800035941'},telephone:'+79529568875',email:'info@anyara.ru'}),
item('Organization','developer',{name:'ГК «Садовое кольцо»'}),
item('ApartmentComplex','complex',{name,description:'Жилой комплекс в Мариуполе. Застройщик — ГК «Садовое кольцо».',address:{'@type':'PostalAddress',addressLocality:'Мариуполь',streetAddress:'проспект Адмирала Лунина, 25'}}),
item('WebSite','website',{name,inLanguage,publisher,url:root}),
item(['WebPage','RealEstateListing'],'webpage',{url:root,name:title,description,inLanguage,isPartOf:ref('website'),about:ref('complex'),publisher,mentions:[ref('plans'),ref('developer')],offers:flat.map(f=>item('Offer','offer-'+f.id,{itemOffered:ref('apartment-'+f.id),price:f.price_rub,priceCurrency:'RUB',availability:'https://schema.org/'+f.developer_availability}))}),
item('ItemList','plans',{name:'Квартиры '+name,numberOfItems:flat.length,itemListElement:flat.map(f=>ref('apartment-'+f.id))}),
...flat.map(f=>item('Apartment','apartment-'+f.id,{identifier:f.id,name:run('labels')[f.bedrooms]+' № '+f.number,containedInPlace:ref('complex'),floorLevel:String(f.floor),floorSize:{'@type':'QuantitativeValue',value:f.area_m2,unitCode:'MTK'},numberOfBedrooms:f.bedrooms}))]}
const tags={description,'og:type':'website','og:locale':'ru_RU','og:site_name':name,'og:title':title,'og:description':social,'og:url':root,'og:image':image,'og:image:width':1200,'og:image:height':630,'og:image:type':'image/jpeg','og:image:alt':alt,'twitter:card':'summary_large_image','twitter:title':title,'twitter:description':social,'twitter:image':image,'twitter:image:alt':alt}
const css=['style','edition','coast','residence','motion','tideline','draft'].map(n=>read(n+'.css')).join('\n').replace(/\/\*[\s\S]*?\*\//g,'').replace(/\s*([{};])\s*/g,'$1').replace(/\s{2,}/g,' ')
const picture='<div class="original scene-pane"><picture><source media="(max-width:540px)" srcset="assets/hero-mobile.webp"><source media="(max-width:1000px)" srcset="assets/hero-tablet.webp"><img class="back" fetchpriority="high" width="1536" height="1024" draggable="false" src="assets/hero-desktop.webp" alt="Вечер на побережье Азовского моря"></picture></div>'
const html=`<!DOCTYPE html><html lang="ru"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow"><title>${title}</title>
<link rel="canonical" href="${root}">
<link rel="icon" href="favicon.ico"><link rel="icon" href="favicon.png" sizes="64x64"><link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="preload" as="font" href="manrope-500-latin-cyrillic.woff2" type="font/woff2" crossorigin>
<link rel="preload" as="image" href="assets/hero-mobile.webp" media="(width <= 540px)" fetchpriority="high">
<link rel="preload" as="image" href="assets/hero-tablet.webp" media="(540px < width <= 1000px)" fetchpriority="high">
<link rel="preload" as="image" href="assets/hero-desktop.webp" media="(width > 1000px)" fetchpriority="high">
${Object.entries(tags).map(([k,v])=>`<meta ${k.startsWith('og:')?'property':'name'}="${k}" content="${v}">`).join('\n')}
${['data','stories','deck','main'].map(n=>`<script defer src="${n}.js?v=31"></script>`).join('')}
<style>${css}</style><link rel="stylesheet" href="choice.css?v=31"><script defer src="choice.js?v=31"></script></head><body data-theme="1"><main>${rendered.replace('<div class="heroTrack"></div>','<div class="heroTrack">'+picture+'</div>')}</main>
${read('index.html').split('</main>')[1].split('</dialog>')[0].trim()}</dialog>
<script type="application/ld+json">${JSON.stringify(schema).replaceAll('<','\\u003c')}</script></body></html>`
fs.writeFileSync('index.html',html)
