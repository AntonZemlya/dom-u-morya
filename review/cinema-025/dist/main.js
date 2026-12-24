const tideLabel='<svg aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><g><path d="M8 16a8 8 0 1 1 16 0M16 1v2M4 6l2 2M28 6l-2 2"/></g><path d="M2 19q3.5-3 7 0t7 0 7 0 7 0M5 24q3-2.7 6 0t6 0 6 0 5 0M11 28q3-2 6 0t5 0"/></svg><span>Оставить заявку</span>'
const $=q=>document.querySelector(q), $$=q=>Array.from(document.querySelectorAll(q)), dlg=$('dialog'), body=document.body
const v=1
const choose=a=>a,num=n=>String(n).padStart(2,'0'),money=n=>Math.round(n).toLocaleString('ru-RU')+' ₽',area=f=>String(f.area_m2).replace('.',',')+' м²'
const home='assets/hero-desktop.webp', arch='assets/architecture.webp',coast='assets/location.webp', sunset='assets/cta.webp'
const labels=['Студия','1 спальня','2 спальни','3 спальни']
const rooms=[['Гостиная','living','Останется выбрать диван и повесить шторы. Обои, ламинат, натяжной потолок, розетки и выключатели предусмотрены в проекте отделки.'],['Кухня','kitchen','На полу ламинат, на стенах обои. Для бытовой техники подготовят выводы.'],['Прихожая','hall','Металлическая входная дверь, межкомнатные двери и готовые покрытия пола и стен.'],['Санузел','bath','На полу плитка, на стенах плитка и краска. Потолок натяжной. В квартире предусмотрен бойлер.']].map(([n,k,d])=>['assets/cinema/'+k+'.webp',n,d])
const points=places
const docs='https://наш.дом.рф/сервисы/каталог-новостроек/объект/69398'
const scenes=[[home,'Первая линия','top'],[arch,'Архитектура','about'],[coast,'У моря','place'],[rooms[0][0],'Интерьеры','finish'],[sunset,'Закат','contacts']]
let seaOnly=false, exactFloor=0,scene=0,room=0,point=0,g=0,month=0,shot=0,filter=-1,budget=20,floorMin=2,sorted='price_rub',size=6,selected=flats[0],rate=6,years=20,down=30,light=[],li=0
const months=Object.keys(albums), photo=(src,alt='',cls='')=>`<img class="${cls}" src="${src}" loading="lazy" alt="${alt}">`
const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches
const icon=(key)=>`<i class="ic ic-${key}" aria-hidden="true"></i>`
const control=(key,label,action,n=0,cls='')=>`<button class="tool ${cls}" aria-label="${label}" title="${label}" data-do="${action}" data-id="${n}">${icon(key)}</button>`
const controls=(k,i,n)=>`<div class="controls">${control('prev','Назад',k,-1)}<span aria-live="polite">${num(i+1)} / ${num(n)}</span>${control('next','Далее',k,1)}</div>`
const btn=(a,t,c='',val='')=>`<button type="button" data-do="${a}" data-id="${val}" class="${c}">${t}</button>`
let effect=0, serial=0, face=0, intent=false,detailsOpen=false, favoritesOnly=false
const likes=new Set()
function menu(){
 const active=$$('section').filter(el=>el.getBoundingClientRect().top<=innerHeight*.39).pop()?.id
 const feature=choose(arch,home,coast)
 const item=(key)=>key==='remote'?btn('remoteInfo','Покупка онлайн'):jump(key,groups[key],key===active?'current':'')
 show(`<div class="navphoto">${photo(feature,'')}<div>${jump('top',seaBrand,'brand')}<p>Мариуполь<br>пр. Адмирала Лунина, 25</p></div></div>
 <div class="directory">
 <div class="navtitle">${jump('top',seaBrand,'brand')}<span class="navCity">Мариуполь</span></div>
 <div class="navmain">${order().filter(k=>['about','plans','pricing','gallery','place','finish'].includes(k)).map(item).join('')}</div>
 <div class="navmore">${['rental','progress','remote','developer','faq','contacts'].map(item).join('')}</div>
 <div class="navfoot">${callLink}${btn('lead',tideLabel,'pill navbook tide')}</div></div>`,'navdlg')
}
function reel(){let n=(scene+1)%scenes.length;return `<div class="sceneNav">${btn('scene',photo(scenes[n][0])+`<span>Далее · ${num(n+1)} / 05<br><b>${scenes[n][1]}</b></span>`,'nextpic',1)}${control('prev','Предыдущий кадр','scene',-1)}${control('next','Следующий кадр','scene',1)}</div>`}
function album(){
 const [,t,d]=gallery[g]
 return `<div class="exhibit"><div class="galleryLead">${tag('Художественные визуализации')}<h2>${choose('Дом в деталях','Галерея','Жизнь у моря')}</h2></div>
 <div class="spread" role="group" aria-label="Галерея дома">
  <div class="viewer"><div class="folioTrack"></div><span class="frameNo">${num(g+1)} <small>/ ${num(gallery.length)}</small></span>
   ${control('zoom','Открыть на весь экран','gallery',g,'enlarge')}
   <div class="frames" role="group" aria-label="Выбрать фотографию">${gallery.map(([,title],i)=>`<button data-do="angle" data-id="${i}" aria-label="${title}" title="${title}" aria-pressed="${i===g}"></button>`).join('')}</div>
  </div>
 </div>
 <div class="caption"><div aria-live="polite" class="sceneCopy"><h3>${t}</h3><p>${d}</p></div><div class="controls">${control('prev','Предыдущая фотография','slide',-1)}${control('next','Следующая фотография','slide',1)}</div></div></div>`
}
function galleryPane(i){
 const el=panel(photo(gallery[i][0],gallery[i][1]),[2,3,7].includes(i)?'portrait':'landscape')
 if(el.classList.contains('portrait'))el.style.setProperty('--tone','url("'+gallery[i][0]+'")')
 return el
}
function progress(){let m=months[month],pics=albums[m],one=pics[shot];return `${tag(v===1?'Фотоотчёт · '+m:'Ход строительства · 2026')}<div class="heading"><h2>${v===1?'Ход строительства':m}</h2>${controls('month',month,months.length)}</div><div class="timeline">${months.map((t,i)=>btn('time',t.split(' ')[0],month===i?'on':'',i)).join('')}</div>
<div class="milestone"><h3>${diary[month][0]}</h3><p>${diary[month][1]}</p></div><div class="report" data-swipe="shot"><div class="viewer">${photo(one[0],one[1])}${control('zoom','Открыть фото строительства','build',0,'enlarge')}</div><div><div class="storytext" aria-live="polite"><h3>${one[1]}</h3><p>${one[2]}</p></div><div class="thumbnails">${pics.map(([src,t],i)=>btn('thumb',photo(src.replace('-1000','-640'),t),shot===i?'active':'',i)).join('')}</div>${controls('shot',shot,pics.length)}</div></div>`}
function developer(){return `<div class="builderInfo">${tag('Застройщик')}<h2>ГК «Садовое кольцо»</h2><p>Группа работает с 2003 года. «Дом у моря» в Мариуполе строит входящее в неё ООО «СЗ „СК Проспект“».</p></div><div class="docbox">${v===1?'<svg class="papers" viewBox="0 0 52 58" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M12 3h23l11 11v35H12zM35 3v12h11M6 9v46h34M20 24h18M20 31h18M20 38h10"/></svg>':''}${tag('ЕИСЖС · Объект № 69398')}<h3>Документы по объекту</h3><p>На портале наш.дом.рф можно посмотреть проектную декларацию, разрешение на строительство и сроки передачи ключей. Сверьте их с договором перед покупкой.</p><a class="pill" href="${docs}" target="_blank" rel="noopener">Открыть на наш.дом.рф</a></div>`}
function contacts(){return `<div class="last">${photo(sunset,'Закат над морем','back')}<div class="wash"></div><div><h2>${choose('Увидеть<br>своими глазами','Запись на просмотр','Встретимся<br>у моря')}</h2><p class="visitCopy">Оставьте номер телефона. Мы перезвоним, ответим на вопросы и поможем выбрать квартиру.</p>${btn('lead','Оставить заявку<i aria-hidden="true"><svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M2 12 25 3l-7 22-6-9zM12 16 25 3M12 16l-1 6 4-3"/></svg></i>','sunsetNote')}</div></div>
<footer>
 <div class="colophon">
  <div class="imprint">${jump('top',seaBrand,'brand')}</div>
  <div class="consult">
    <h3>Консультации и подбор квартир</h3>
    <a class="call" href="tel:+79529568875">+7 (952) 956-88-75</a>
    <a class="write" href="mailto:info@anyara.ru">info@anyara.ru</a>
  </div>
  <div class="footSections" role="navigation" aria-label="Разделы сайта">
    ${jump('plans','Квартиры и цены')}${jump('pricing','Способы покупки')}${jump('progress','Ход строительства')}${jump('developer','Документы')}
  </div>
 </div>
 <div class="credits">
  <div><span>© 2026 ЖК «Дом у моря»</span><span>Информация не является публичной офертой</span></div>
  <div><a href="privacy.html" target="_blank" rel="noopener">Политика обработки персональных данных</a>${btn('privacy','Настройки аналитики')}</div>
 </div>
</footer>`}
let coverDeck,galleryDeck,lightDeck,roomDeck
const still={get matches(){return reduced()||effect===4}}
function panel(markup,cls=''){
 const el=document.createElement('div')
 el.className=cls
 el.innerHTML=markup
 for(const img of el.querySelectorAll('img')){img.draggable=false;if(!img.hasAttribute('loading'))img.loading='eager'}
 return el
}
// One timed sequence per scene, shared by arrows, dragging, keyboard and wheel.
function transition(kind){
 if(kind==='room')return {duration:570,frames:(p,d)=>[{opacity:1-p,transform:'scale('+(1+.028*p)+')'},{opacity:1,transform:'scale('+(1+.025*(1-p))+')'}]}
 if((kind==='gallery'||kind==='tour')&&!effect)return {duration:835,frames(p,d){
  const edge=(d>0?100:0)-d*100*p,side=d>0?0:100
  const peak=Math.sin(Math.PI*p)*4.1*d,curve=[]
  for(let n=0;n<=32;n++)curve.push((edge+peak*Math.sin(n*Math.PI/16))+'% '+(n*3.125)+'%')
  return [{clipPath:'polygon('+side+'% 0,'+curve.join(',')+','+side+'% 100%)',transform:'none'},
    {transform:'scale('+(1+.058*(1-p))+') translateX('+(d*2.6*(1-p))+'%)'}]
 }}
 if(kind==='light')return {duration:300,frames:p=>[{opacity:1-p},{opacity:1}]}
 const mode=kind==='cover'?1:effect
 return {glint:mode===1,duration:[0,2100,1720,1950][mode],frames(p,d){
  // The travelling edge is the only area where both exposures are visible.
  const wipe=(angle,x,w)=>'linear-gradient('+angle+'deg,transparent '+(x-w)+'%,#000 '+(x+w)+'%)'
  if(mode===2)return [
   {transform:'perspective(1250px) translateX('+(d*10*p)+'%) rotateY('+(d*11*p)+'deg)',
    maskImage:wipe(d>0?90:270,110*p-5,5)},
   {transform:'perspective(1250px) rotateY('+(-d*4*(1-p))+'deg) scale('+(1+.06*(1-p))+')'}]
  if(mode===3){
   const radius=144*p-12
   return [{maskImage:'radial-gradient(ellipse farthest-corner at '+(d>0?'30% 82%':'70% 82%')+',transparent '+(radius-12)+'%,#000 '+(radius+12)+'%)'},{opacity:1}]
  }
  return [{maskImage:wipe(d>0?101:259,118*p-9,9)},{opacity:1}]
 }}
}
function mountDeck(kind,stage,media,list,initial,render,change){
 stage.classList.add('swipable')
 if(list.length<2){stage.classList.remove('swipable');media.append(render(initial));change(initial);return null}
 const drawings=list[0][0].endsWith('.svg')
 // Warm only the neighbours, when the visitor is close to this gallery.
 let nearby=!window.IntersectionObserver,position=initial
 const warm=()=>{
  if(kind==='cover'||!nearby||drawings||navigator.connection?.saveData)return
  for(const n of [-1,1]){
   const j=(position+n+list.length)%list.length
   const img=new Image()
   img.fetchPriority='low'
   img.src=kind==='cover'&&j===0&&innerWidth<=1000?'assets/hero-tablet.webp':list[j][0]
  }
 }
 const observer=nearby?null:new IntersectionObserver(entries=>{
   if(entries.some(entry=>entry.isIntersecting)){nearby=true;observer.disconnect();warm()}
 },{rootMargin:'500px'})
 observer?.observe(stage)
 const deck=createSceneDeck({stage,media,count:list.length,initial,render,
  change(i){position=i;change(i);warm()},reduced:drawings?{matches:true}:still,
  swipeOnButtons:kind==='gallery'||kind==='room',transitionFor:()=>transition(kind)})
 return {go:deck.go,destroy(){observer?.disconnect();deck.destroy()}}
}
function initDecks(){
 const coverStage=v===2?$('.poster'):$('#top')
 coverDeck=mountDeck('cover',coverStage,$('.heroTrack'),scenes,scene,i=>(i===0&&$('.heroTrack .original'))||panel(
  '<picture>'+(i?'':'<source media="(max-width:540px)" srcset="assets/hero-mobile.webp"><source media="(max-width:1000px)" srcset="assets/hero-tablet.webp">')+
  '<img class="back" '+(i?'':'fetchpriority="high"')+' src="'+scenes[i][0]+'" alt="'+(i?scenes[i][1]:'Вечер на побережье Азовского моря')+'"></picture>',i?'':'original'),i=>{
   scene=i
   if($('#reel')){
    const next=$('#reel .nextpic'),j=(i+1)%scenes.length
    next.querySelector('img').src=scenes[j][0]
    next.querySelector('span').innerHTML='Далее · '+num(j+1)+' / 05<br><b>'+scenes[j][1]+'</b>'
   }
   if($('.miniReel span'))$('.miniReel span').textContent=num(i+1)+' / 05'
  })
 const finishStage=$('#finish');finishStage.setAttribute('aria-label','Чистовая отделка')
 roomDeck=mountDeck('room',finishStage,$('.roomTrack'),rooms,room,i=>{const el=panel(photo(rooms[i][0],rooms[i][1]));el.style.setProperty('--room-bg','url('+rooms[i][0]+')');return el},i=>{
   room=i
   $$('#finish .roomnav button').forEach((b,j)=>{b.setAttribute('aria-pressed',j===i);b.classList.toggle('on',j===i)})
   $$('#finish .roomCopy p').forEach((el,j)=>el.setAttribute('aria-hidden',i!==j))
 })
 const stage=$('#gallery .spread')
 galleryDeck=mountDeck('gallery',stage,stage.querySelector('.folioTrack'),gallery,g,galleryPane,i=>{
   g=i
   $$('#gallery [data-do=angle]').forEach((el,k)=>el.setAttribute('aria-pressed',k===i))
   stage.querySelector('.enlarge').dataset.id=i
   $('#gallery .frameNo').firstChild.nodeValue=num(i+1)+' '
   $('#gallery .caption h3').textContent=gallery[i][1]
   $('#gallery .caption p').textContent=gallery[i][2]
 })
}
function lightbox(items,i){
 light=items;li=i
 show(`<div><div class="viewer" role="group" aria-label="Фотографии крупным планом"></div><div class="heading">${items[i][0].endsWith('.svg')?btn('backplan','К квартире','line'):''}<div aria-live="polite"><b></b><p></p></div>${controls('light',i,items.length)}</div></div>`,'light')
 const stage=$('.light .viewer')
 lightDeck=mountDeck(items===gallery?'tour':items===rooms?'room':'light',stage,stage,items,i,j=>panel(photo(items[j][0],items[j][1])),j=>{
  li=j
  $('.light .heading b').textContent=items[j][1]
  $('.light .heading p').textContent=items[j][2]||''
  $('.light .controls span').textContent=num(j+1)+' / '+num(items.length)
 })
}
function closeDeck(){lightDeck?.destroy();lightDeck=null}
dlg.addEventListener('close',()=>{if(!dlg.open)closeDeck()})
function capture(box){
 const img=box?.querySelector('img')
 if(!img)return null
 const style=getComputedStyle(img)
 return {src:img.currentSrc||img.src,fit:style.objectFit,position:style.objectPosition,background:getComputedStyle(box).backgroundColor}
}
function film(box,past,dir=1,context='preview'){
 if(!past||!box||reduced()||effect===4||!box.animate)return
 const target=box.querySelector('img')
 if(!target||target.src===past.src||target.currentSrc===past.src)return
 const duration={finish:680,progress:320}[context]||260
 const overlay=document.createElement('div')
 overlay.className='exposure'
 const old=new Image()
 old.alt='';old.src=past.src
 Object.assign(old.style,{objectFit:past.fit,objectPosition:past.position,backgroundColor:past.background})
 overlay.append(old)
 box.insertBefore(overlay,target.nextSibling)
 const id=++serial
 box.dataset.cut=id
 function run(){
 if(!overlay.isConnected||box.dataset.cut!=id){overlay.remove();return}
 const ease='cubic-bezier(.42,0,.24,1)',settings={duration,easing:ease,fill:'both'}
 const fade=overlay.animate([{opacity:1},{opacity:0}],settings)
 fade.onfinish=()=>overlay.remove()
 }
 target.loading='eager'
 target.decode().then(run,()=>overlay.remove())
}
function repaint(id,dir=1,context=id){
 const e=$('#'+id),q=id==='finish'?'.finishframe':'.viewer'
 const past=capture(e.querySelector(q))
 const last=document.activeElement, key=e.contains(last)&&last.dataset.do?[last.dataset.do,last.dataset.id]:null
 e.innerHTML=sections[id]()
 film(e.querySelector(q),past,dir,context)
 if(key)e.querySelector('[data-do="'+key[0]+'"][data-id="'+key[1]+'"]')?.focus({preventScroll:true})
}
const opts=(id,name,items,val)=>`<label>${name}<select id="${id}">${items.map(([n,t])=>`<option value="${n}" ${n==val?'selected':''}>${t}</option>`).join('')}</select></label>`
const taste=f=>btn('fav',icon('heart')+'<span class="sr">'+(likes.has(f.number)?'Убрать из избранного':'В избранное')+'</span>','save '+(likes.has(f.number)?'liked':''),f.number)
const hasSea=f=>f.features.includes('Вид на море')
const planIndex=f=>Math.max(0,f.plans.findIndex(p=>p.type==='unfurnished'))
const cleanPlan=f=>f.plans[planIndex(f)].local_path.replace('.svg','.preview.webp')
const detailsArt=[
['Чистовая отделка','Чистовая отделка','M5 5h24a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM31 10h5v11H17v5M14.5 26h5v10h-5z M10 5v6M14 5v3'],
['Вид на море','Вид на море','M2 25q4-4 9 0t9 0 9 0 9 0M6 31q4-3 8 0t8 0 8 0M10 19a10 10 0 0 1 20 0M20 2v3M5 9l2 2M35 9l-2 2'],
['1 балкон','Балкон','M7 20V4h26v16M20 4v16M2 20h36M4 20v14h32V20M10 20v14M17 20v14M24 20v14M30 20v14M2 36h36M11 15l4-5M11 10l1-1'],
['Гардероб','Гардероб','M4 6h32M16 12a4 4 0 1 1 4 4v4L4 29a2 2 0 0 0 1 4h30a2 2 0 0 0 1-4l-16-9M13 24q7 6 14 0'],
['2 с/у','Два санузла','M2 20h36M4 20v3a9 9 0 0 0 9 9h14a9 9 0 0 0 9-9v-3M5 20V8a4 4 0 0 1 8 0M9 10h8M10 14v1M13 14v1M16 14v1M12 32l-2 4M28 32l2 4']]
function perks(f){
 return detailsArt.filter(([key])=>f.features.includes(key)).map(([key,label,d])=>`<span data-feature="${key}"><svg viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>${label}</span>`).join('')
}
function card(f){
 return `<div class="lot blueprint">${taste(f)}
 ${btn('flat',`<span class="lotname">${labels[f.bedrooms]} · № ${f.number}</span><b>${area(f)}</b><span class="storey">${f.floor} этаж из 18</span>
 <span class="planPrint"><span class="bounds">${photo(cleanPlan(f),'План квартиры '+f.number)}<i></i><i></i><i></i><i></i></span></span>
 <span class="perks">${perks(f)}</span>
 <span class="amount"><strong>${money(f.price_rub)}</strong><span>${money(f.price_per_m2_rub)}/м²</span></span>`,'lotbutton',f.number)}
 ${actions(f)}</div>`
}
function plans(){
 const n=[budget!=20,seaOnly,exactFloor>0,sorted!=='price_rub'].filter(Boolean).length
 return `${tag('Каталог на 24 декабря 2026 года')}<div class="heading"><h2>${choose('Квартиры и цены','Выбор квартиры','Планировки')}</h2><span>${flats.length} квартиры · ${new Set(flats.map(f=>f.plan_group_id)).size} планировок</span></div>
 ${intent?'<div class="picknotice">Выберите квартиру для расчёта. Нажмите «Выбрать для расчёта» под ценой.'+btn('payment','Вернуться к расчёту','line')+'</div>':''}
 <div class="filters"><div>${['Все',...labels].map((t,i)=>btn('filter',t,i-1===filter?'on':'',i-1)).join('')}</div>
 ${btn('saved','Избранное · '+likes.size,favoritesOnly?'on':'')}<button data-do="toggleFilters" aria-expanded="${detailsOpen}" aria-controls="extraFields">${detailsOpen?'Свернуть':'Фильтры'}${n?' · '+n:''} ${icon('tune')}</button></div>
 <div id="extraFields" ${detailsOpen?'':'hidden'}><label>Стоимость${budgetField('budget')}</label>
 ${opts('level','Этаж',[[0,'Любой'],...[...new Set(flats.map(f=>f.floor))].sort((a,b)=>a-b).map(f=>[f,f+' этаж'])],exactFloor)}
 ${opts('seaview','Вид из окон',[[0,'Все варианты'],[1,'Вид на море'],[2,'На море и город']],+seaOnly)}
 ${opts('sort','Сортировка',[['price_rub','Сначала дешевле'],['area_m2','По площади'],['floor','По этажу']],sorted)}</div><div id="results">${results()}</div>`
}
function actions(f){
 return `<div class="actions">${btn('askFlat','Уточнить наличие','inquire',f.number)}${btn('mortgage',intent?'Выбрать для расчёта':'Рассчитать ипотеку','estimate',f.number)}</div>`
}
function compareHomes(){
 const pair=[flat(87),flat(210)]
 const diff=Math.abs(pair[0].area_m2-pair[1].area_m2).toFixed(1).replace('.',',')
 show(`${tag("Две квартиры с одной спальней")}<h3>7-й и 15-й этажи</h3><p>У этих двух квартир площадь отличается всего на ${diff}&nbsp;м². На 15-м этаже потолок на 45&nbsp;см выше.</p>
 <div class="pair">${pair.map((f,i)=>`<div class="pairHome">${taste(f)}<button class="pairPlan" data-do="flat" data-id="${f.number}"><strong>${f.floor}-й этаж</strong><span>№ ${f.number} · ${area(f)}</span><div class="pairHeight">Потолок <b>${i?'3,23':'2,78'} м</b></div>${photo(cleanPlan(f),'Открыть квартиру № '+f.number)}<b>${money(f.price_rub)}</b></button>${actions(f)}</div>`).join('')}</div>`,'floorPair')
 dlg.setAttribute('aria-label','Сравнить 7-й и 15-й этажи')
}
function openFlat(f,p=planIndex(f)){
 face=p;selected=f
 show(`<div class="drawing"><div class="viewer">${photo(f.plans[p].local_path,'План квартиры № '+f.number)}${control('zoom','Увеличить план','largePlan',0,'enlarge')}</div><div>${f.plans.map(({type},i)=>btn('drawing',({furnished:'С мебелью',unfurnished:'Без мебели',floor:'На этаже'})[type],p===i?'on':'',i)).join('')}</div></div>
 <div class="lotdesc">${tag('Дом у моря · Квартира № '+f.number)}${taste(f)}<h3>${labels[f.bedrooms]}<br>${area(f)}</h3><div class="metrics">${[['Этаж',f.floor+' из 18'],['Секция',f.section],['Сдача','IV кв. 2027'],['Отделка','Чистовая'],['Цена за м²',money(f.price_per_m2_rub)]].map(([a,b])=>`<div><span>${a}</span><b>${b}</b></div>`).join('')}</div>
 <p>${f.features.filter(x=>x!=='Чистовая отделка').join(' · ')}</p><h4>${money(f.price_rub)}</h4><small>Цена на 24 декабря 2026</small>
 ${actions(f)}</div>`,'aptdlg')
}
const methods=[
 ['Господдержка','2%','Для покупки новостройки в новых регионах. В примере лимит кредита 6 млн ₽, взнос от 10,1%. Если квартира дороже, разницу добавляем к взносу.',2,30,6000000,.101],
 ['Семейная ипотека','6%','Пример для семьи с тремя детьми и взносом от 20%. В расчёте до 10 млн ₽ на 15 лет. Реальная ставка и доступная сумма зависят от состава семьи и решения банка.',6,15,10000000,.2],
 ['Полная оплата','100%','Вся стоимость квартиры вносится без кредита. Сумма и срок оплаты фиксируются в договоре.',0,0,0,1]
]
let method=0,auto=true,own=0,capital=0,custom=false,capOpen=false
rate=2;years=30
function financial(){
 let cost=selected.price_rub, m=methods[method], full=method===2
 let required=full?cost:custom?0:Math.max(Math.ceil(cost*m[6]),cost-m[5])
 let mat=full?0:capital
 let cash=full?cost:auto?Math.max(0,(custom?Math.ceil(cost*.2):required)-mat):own
 let loan=cost-cash-mat, r=rate/1200
 let error=full?'':loan<=0?'Общая сумма взноса должна быть меньше цены квартиры. Для покупки без кредита выберите полную оплату.':loan>cost-required?'До минимального взноса по этому примеру не хватает '+money(required-cash-mat)+'. Подберите взнос автоматически.':!(years>=1&&years<=30&&Number.isInteger(years)&&rate>=0&&rate<=50)?'Укажите срок от 1 до 30 полных лет и ставку от 0 до 50%.':''
 let monthly=full||error?0:r===0?loan/(years*12):loan*r/(1-(1+r)**(-years*12))
 return {cash,mat,loan,monthly,error,required,full,cost}
}
function receipt(){
 const {cash,mat,loan,monthly,error,full,cost}=financial()
 let lines=full?[['Кредит','Не нужен']]:[['Своими деньгами',money(cash)],...(mat>0?[['Маткапитал',money(mat)]]:[]),['Сумма кредита',money(loan)],['Доход для ориентира',money(monthly/.4)+' в мес.']]
 return error?`<div role="alert" class="notice">${error}</div>`:`${tag(full?'Разовый платёж':'Платёж в месяц')}<strong id="monthly">${money(full?cost:monthly)}</strong><div class="metrics">${lines.map(([t,z])=>`<div><span>${t}</span><b>${z}</b></div>`).join('')}</div><small>${full?'По проекту предусмотрен договор участия в долевом строительстве с расчётами через счёт эскроу.':'Ориентировочный расчёт по одной ставке на весь срок, без страховки. Для оценки дохода берём платёж за 40% дохода. Условия и доступность программы уточните в банке.'}</small>
 <div class="receiptActions">${btn('offer',full?'Обсудить оплату':'Обсудить расчёт','pill')}${btn('pdf','Скачать PDF','line')}</div>`
}
const pluralYears=n=>n%100>=11&&n%100<=14?'лет':n%10===1?'год':[2,3,4].includes(n%10)?'года':'лет'
function pricing(){
 const f=selected, x=financial()
 return `${tag('Способы покупки')}<h2>Три способа стать владельцем</h2><div class="ways">${methods.map(([t,b,d],i)=>`<button data-do="program" data-id="${i}" aria-pressed="${method===i}"><strong>${b}</strong><b>${t}</b><span>${d}</span></button>`).join('')}</div>
 <div class="funds"><div><div class="chosen">${photo(cleanPlan(f),'Выбранная планировка')}<div>${tag('Квартира № '+f.number+' · '+f.floor+' этаж · '+area(f))}<h3>${money(f.price_rub)}</h3>${btn('choose','Сменить планировку','line')}</div></div>
 ${x.full?'<h3>Оплата без ипотеки</h3><p>Проверьте цену, реквизиты счёта эскроу и срок перечисления средств в договоре.</p>':`<div class="setting">
 <label for="own">Собственные средства</label><div class="unit"><input id="own" type="text" class="rubles" autocomplete="off" inputmode="numeric" value="${rubles(x.cash)}"><span>₽</span></div>
 <input id="contribution" aria-label="Собственные средства" type="range" min="0" max="${x.cost-1}" step="1" style="--pct:${100*x.cash/(x.cost-1)}%" value="${x.cash}">
 <div class="cashline"><span id="cashsum">${money(x.cash+x.mat)} · ${Math.round(1000*(x.cash+x.mat)/x.cost)/10}%</span>${btn('autofill','Подобрать взнос','line')}</div>
 <label class="capitalSwitch" for="enablecapital">
  <input type="checkbox" role="switch" id="enablecapital" aria-controls="capitalFields" ${capOpen?'checked':''}>
  <svg aria-hidden="true" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="M23 12V9H6a2 2 0 0 1-.5-4L19 2v7M4 7v15q0 2 2 2h17v-6"/><path d="M25 12h-6a3 3 0 0 0 0 6h6zM19.5 15h.5"/></svg>
  <span>Использовать маткапитал</span><i aria-hidden="true"></i>
 </label>
 <div id="capitalFields" ${capOpen?'':'hidden'}><label for="capital">Маткапитал в составе взноса</label><div class="unit"><input id="capital" class="rubles" autocomplete="off" type="text" inputmode="numeric" value="${rubles(capital||'')}"><span>₽</span></div><small>Укажите доступный остаток. Использование средств согласуйте с банком и Социальным фондом.</small></div>
 <div class="terms"><div><label for="rate">Ставка в год</label><div class="unit"><input id="rate" type="number" min="0" max="50" step=".01" inputmode="decimal" value="${rate}"><span>%</span></div>
 <div class="presets">${[2,6,10,15].map(t=>btn('rateChoice',t+'%',rate===t?'on':'',t)).join('')}</div></div>
 <div><label for="years">Срок кредита</label><div class="unit"><input id="years" type="number" min="1" max="30" inputmode="numeric" value="${years}"><span id="yearunit">${pluralYears(years)}</span></div>
 <input type="range" id="term" min="1" max="30" step="1" style="--pct:${100*(years-1)/29}%" value="${years}" aria-label="Срок кредита в годах"><div class="limits"><span>1 год</span><span>30 лет</span></div></div></div>
 <small id="programHint">${hint()}</small></div>`}</div>
 <div class="statement"><div class="costLine"><span>Стоимость квартиры</span><strong>${money(x.cost)}</strong></div><div class="estimateBody" aria-live="polite">${receipt()}</div></div></div>`
}
function hint(){return custom?'Свой расчёт без ограничений программы. Нажмите на способ покупки, чтобы вернуть пример.':'Лимит в примере — '+money(methods[method][5])+'. Взнос учитывает разницу между ценой и лимитом.'}
function setMode(n){method=n;rate=methods[n][3];years=methods[n][4];custom=false;auto=true;repaint('pricing')}
function refreshMath(){
 if(!$('#rate').value||!$('#years').value||Number($('#rate').value)<0){$('.estimateBody').textContent='Заполните ставку и срок.';return}
 let x=financial()
 if(auto)$('#own').value=rubles(x.cash)
 $('#contribution').value=x.cash
 for(const slider of [$('#contribution'),$('#term')])slider.style.setProperty('--pct',(slider.value-slider.min)*100/(slider.max-slider.min)+'%')
 $('#cashsum').textContent=money(x.cash+x.mat)+' · '+(Math.round(1000*(x.cash+x.mat)/x.cost)/10)+'%'
 $('#programHint').textContent=hint()
 $$('.presets button').forEach(b=>b.classList.toggle('on',+b.dataset.id===rate))
 $('.estimateBody').innerHTML=receipt()
}
function cashDigits(value){return String(value).replace(/\D/g,'')}
function rubles(value){return String(value).replace(/\B(?=(\d{3})+(?!\d))/g,'\u00a0')}
function editRubles(el){
 const raw=el.value, digits=cashDigits(raw)
 const clean=digits.replace(/^0+(?=\d)/,'')
 const before=cashDigits(raw.slice(0,el.selectionStart)).length
 let left=Math.max(0,before-(digits.length-clean.length))
 const formatted=rubles(clean)
 if(formatted!==raw){
  let pos=0
  while(left && pos<formatted.length){if(formatted[pos++]!=='\u00a0')left--}
  el.value=formatted
  el.setSelectionRange(pos,pos)
 }
 return Number(clean)
}
document.addEventListener('beforeinput',e=>{
 const el=e.target
 if(!el.matches?.('input.rubles')||!e.cancelable)return
 if(e.inputType==='insertText'&&e.data&&/\D/.test(e.data)){e.preventDefault();return}
 const i=el.selectionStart
 if(i!==el.selectionEnd)return
 if(e.inputType==='deleteContentBackward'&&el.value[i-1]==='\u00a0')el.setSelectionRange(i-2,i)
 if(e.inputType==='deleteContentForward'&&el.value[i]==='\u00a0')el.setSelectionRange(i,i+2)
})
document.addEventListener('paste',e=>{
 const el=e.target
 if(!el.matches?.('input.rubles')||!e.clipboardData)return
 e.preventDefault()
 const value=e.clipboardData.getData('text').replace(/\s/g,'').replace(/₽$/,'')
 if(!/^\d+([.,]\d{1,2})?$/.test(value))return
 el.setRangeText(value.split(/[.,]/)[0],el.selectionStart,el.selectionEnd,'end')
 adjust(el)
})
function adjust(el){
 let n=['capital','own'].includes(el.id)?editRubles(el):Math.max(0,+el.value||0)
 switch(el.id){
 case 'own':case 'contribution':auto=false;own=Math.round(n);if(el.id==='contribution')$('#own').value=rubles(own);break
 case 'capital':capital=Math.round(n);break
 case 'term':$('#years').value=el.value
 case 'rate':case 'years':
 $('#term').value=$('#years').value
 $('#yearunit').textContent=pluralYears(+$('#years').value)
 if(!el.value||+el.value<0){$('.estimateBody').innerHTML='<p>Заполните ставку и срок.</p>';return}
 rate=+$('#rate').value;years=+$('#years').value
 if(!$('#rate').value||!$('#years').value||Number($('#rate').value)<0){$('.estimateBody').textContent='Заполните ставку и срок.';return}
 custom=rate!==methods[method][3]||years>methods[method][4]
 if(auto&&custom){own=Number(cashDigits($('#own').value));auto=false}
 break
 default:return
 }
 refreshMath()
}
function selection(){return 'Квартира № '+selected.number+' · '+area(selected)+' · '+money(selected.price_rub)}
function quote(){const x=financial();return (custom?'Свой расчёт':methods[method][0])+(x.full?' · '+money(x.cost):' · '+rate+'% · '+years+' лет · '+money(x.monthly)+' в месяц')}
let pdfReady
function loadPDF(){
 if(window.jspdf?.jsPDF)return Promise.resolve()
 return pdfReady??=new Promise((resolve,reject)=>{
  const lib=document.createElement('script')
  lib.src='assets/vendor/jspdf.umd.min.js'
  lib.onload=()=>window.jspdf?.jsPDF?resolve():lib.onerror()
  lib.onerror=()=>{pdfReady=null;lib.remove();reject(new Error('PDF library unavailable'))}
  document.head.append(lib)
 })
}
async function calcPDF(b){
 const f=selected,x=financial(),caption=selection(),terms=quote()
 b.disabled=true;b.textContent='Готовим PDF'
 try{
 await loadPDF()
 const c=document.createElement('canvas');c.width=1240;c.height=1754
 const ctx=c.getContext('2d');ctx.fillStyle='#faf9f2';ctx.fillRect(0,0,c.width,c.height)
 const write=(t,y,sz=32)=>{ctx.font=sz+'px M, Arial';ctx.fillStyle='#183f36';ctx.fillText(t,92,y,1056)}
 write('Дом у моря',140,78);write('Мариуполь  /  пр. Адмирала Лунина, 25',210);write(caption,320,44);write(terms,400,34)
 const img=new Image();img.src=cleanPlan(f);await img.decode()
 const scale=Math.min(980/img.naturalWidth,560/img.naturalHeight);ctx.drawImage(img,(1240-img.naturalWidth*scale)/2,460,img.naturalWidth*scale,img.naturalHeight*scale)
 write('Собственные средства     '+money(x.cash),1110)
 if(!x.full){
  let y=1175
  if(x.mat>0){write('Материнский капитал     '+money(x.mat),y);y+=65}
  write('Сумма кредита     '+money(x.loan),y)
  write('Доход при платеже в 40% дохода     '+money(x.monthly/.4),y+65)
 }
 write('Каталог на 24.12.2026. Пример для сравнения, без страховки.',1450,26);write('Условия уточняйте в банке. Не является публичной офертой.',1500,26);write('Агентство «Яра»     +7 (952) 956-88-75     info@anyara.ru',1620)
 const pdf=new window.jspdf.jsPDF({unit:'mm',format:'a4'});pdf.addImage(c.toDataURL('image/jpeg',.94),'JPEG',0,0,210,297);pdf.save('Dom-u-morya-'+f.number+'.pdf')
 }catch(err){console.error('PDF export',err.message);b.textContent='Повторить загрузку';b.disabled=false;return}
 b.textContent='Скачать PDF';b.disabled=false
}


const jump=(id,t,c='')=>`<a href="#${id}" class="${c}">${t}</a>`
const tag=t=>`<div class="tag">${t}</div>`

const groups={rental:'Квартира для аренды',about:'О доме',finish:'Отделка',place:'Расположение',gallery:'Галерея',plans:'Квартиры',pricing:'Покупка',developer:'Застройщик и документы',progress:'Строительство',faq:'Вопросы',contacts:'Контакты'}
const order=()=>choose(['about','gallery','finish','place','plans','pricing','rental','progress','developer','faq','contacts'],['plans','pricing','rental','about','finish','gallery','place','progress','developer','faq','contacts'],['place','about','finish','plans','gallery','pricing','rental','progress','developer','faq','contacts'])
const seaBrand=`<svg class="seaMark" viewBox="0 0 64 52" fill="none" aria-hidden="true">
 <g stroke="currentColor" stroke-width="1.55" stroke-linejoin="round" stroke-linecap="round">
 <path d="M14 37a22 22 0 1 1 36-2" stroke="#f3d9aa"/>
 <path d="M22 36V20l11-9 5 5v21M26 36V17m4 20V14m3-3v27m5-12 5 4v9"/>
 </g>
 <path fill="currentColor" d="M0 44Q14 32 34 40T64 40Q53 51 32 44T0 44ZM4 47Q14 39 31 46T56 47Q47 55 30 49T4 47Z"/>
</svg><span class="seaName"><span class="seaTitle">Дом у моря</span><i aria-hidden="true"></i><small>Жилой комплекс</small></span>`
const receiver='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M7.6 3.2c-.9-1.6-4.9.4-4.9 2.8 0 6.4 8.6 15.1 15.2 15.1 2.4 0 4.3-3.9 2.8-4.9l-3.6-2a1.6 1.6 0 0 0-2 .3l-1.5 1.6a16.2 16.2 0 0 1-5.8-5.8l1.5-1.6a1.65 1.65 0 0 0 .3-2z"/><path d="M14 3a8 8 0 0 1 7 7M14 7a4 4 0 0 1 3 3"/></svg>'
const callLink=`<a class="phone" aria-label="Позвонить +7 (952) 956-88-75" href="tel:+79529568875">${receiver}<span>+7 (952) 956-88-75</span></a>`
function header(){return `<header>${jump('top',seaBrand,'brand')}<nav>${choose(['about','place','finish','plans'],['plans','pricing','progress','contacts'],['place','about','gallery','plans']).map(k=>jump(k,groups[k])).join('')}</nav><div class="right">${callLink}${btn('lead',tideLabel,'small tide')}${btn('menu','<span>Меню</span><svg class="menuGlyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M3 6H21"/><path d="M3 12H21"/><path d="M3 18H21"/></svg>','menu')}</div></header>`}
function headline(){
 return `<h1 class="projectTitle"><span class="abbr">ЖК</span> <span class="wordmark">${v===3?'Дом <em>у моря</em>':'Дом у моря'}</span> <span class="city">Мариуполь</span></h1>`
}
function cover(){
 const img='<div class="heroTrack"></div>'
 const mini='<div class="miniReel">'+controls('scene',scene,scenes.length)+'</div>'
 return `<section id="top">${choose(
 `${img}<div class="shade"></div><div class="cinema">${headline()}<div class="baseline"><p>Первая береговая линия.<br>Квартиры с чистовой отделкой.</p>${jump('plans','Выбрать квартиру ','pill white')}</div></div><div class="nextshot" id="reel">${reel()}</div>`,
 `<div class="mast">${headline()}<p>Адрес<br>пр. Адмирала Лунина, 25</p><p>Сдача дома<br>IV квартал 2027</p></div><div class="poster">${img}${mini}<div class="stamp">${jump('finish','<b>+</b> Чистовая отделка')}</div><div class="quick">${tag('Подбор квартиры')}<div>${['Все','Студия','1','2','3'].map((t,i)=>btn('quick',t,filter==i-1?'on':'',i-1)).join('')}</div><label>Бюджет ${budgetField('quickbudget')}</label>${btn('match','Показать квартиры','pill')}</div></div>`,
 `${img}<div class="shade"></div>${mini}<div class="riv">${headline()}<p>На первой линии Азовского моря</p>${jump('plans','Выбрать квартиру &nbsp;','pill')}</div><div class="chapters">${[['about',arch,'Дом'],['place',coast,'Берег'],['finish',rooms[0][0],'Интерьеры']].map(([id,path,t])=>jump(id,photo(path)+t+'')).join('')}</div>`)} </section>`
}

function architectureMark(i){
 const drawing=[
 '<path d="M5 42h38M10 42V14l17-8 11 6v30M27 6v36M32 16v21M15 17v20M21 14v23"/><path class="glint" d="M7 10a19 19 0 0 1 11-6M40 17a18 18 0 0 1 3 14"/>',
 '<path d="M6 22V7h36v34H6V29M20 7v15h-5m5 7v12m7-19h15M32 22v8m0 7v4"/><path class="glint" d="M6 29h7a7 7 0 0 0-7-7m14 7h7a7 7 0 0 0-7-7M28 11h10"/>',
 '<path d="M5 42h38M9 42V14h30v28M14 42V19h20v23M24 19v23"/><path class="glint" d="m14 9 4-4 4 4m4-4 4 4 4-4M7 20v4"/>'
 ]
 return `<svg class="archMark" viewBox="0 0 48 48" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">${drawing[i]}</svg>`
}
function about(){return `<div class="detail">${tag('Архитектура')}<h2>Маяк на первой линии</h2><p>Утром распахнуть балкон и услышать море. Вечером успеть на закат, просто выйдя из дома. На проспекте Адмирала Лунина у самой воды растёт восемнадцатиэтажная башня.</p><div class="numbers">${[[18,'этажей'],[258,'квартир'],[3,'лифта']].map(([a,b],i)=>`<div>${architectureMark(i)}<strong>${a}</strong>${b}</div>`).join('')}</div></div><div class="archimg">${photo(arch,'Архитектурный образ дома')}<button data-do="compare" class="photoAction"><svg viewBox="0 0 24 24"><path d="M3 20V9h6v11m5 0V3h6v17M1 20h22M6 4h3m-2-2 2 2-2 2"/></svg>Сравнить 7-й и 15-й этажи</button></div>`}
function finish(){return `<div class="finishframe"><div class="roomTrack"></div><div class="wash"></div><div class="finishhead">${tag('Во всех квартирах')}<h2>Чистовая<br> отделка</h2>${btn('incl','Что входит в стоимость','pill white')}</div>${control('zoom','Открыть интерьер','roomphoto',0,'enlarge')}</div><div class="spec"><div class="roomnav" role="group" aria-label="Выбрать комнату">${rooms.map((r,i)=>btn('selectroom',r[1],room==i?'on':'',i)).join('')}</div><div><div class="roomCopy" aria-live="polite">${rooms.map((r,j)=>`<p aria-hidden="${j!==room}">${r[2]}</p>`).join('')}</div><small>Визуализация интерьера. Мебель в стоимость не входит.</small></div></div>`}
function locationPart(){let [name,n,how,d]=points[point];return `<div class="shore">${photo(coast,'Прогулка вдоль берега','back')}<div class="wash"></div><div>${tag('Приморский район')}<h2>${choose('Вдоль моря','Время в пути','Прогулка<br>к морю')}</h2><p class="shoreAddress">Мариуполь, пр. Адмирала Лунина, 25</p><a class="photoAction" href="https://yandex.ru/maps/?rtext=47.067329%2C37.50867~${encodeURIComponent('Мариуполь, '+name)}&rtt=${point?'auto':'pd'}" target="_blank" rel="noopener"><svg viewBox="0 0 24 24"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.8"/></svg>Маршрут в Яндекс Картах</a></div></div><div class="near"><div class="dest">${points.map(([t,m,w],i)=>btn('dest',`<span>${t}</span><b>${m} мин ${w}</b>`,point==i?'on':'',i)).join('')}</div><div id="journey" data-swipe="journey"><strong>${n} мин</strong> <b>${how}</b><p>${d}</p></div><small>Время в пути от ЖК указано ориентировочно. Расстояние до пляжа зависит от выбранного спуска.</small></div>`}
const byView=(f,k)=>hasSea(f)&&(k===1||f.features.includes('Вид на город'))
function rental(){
 return `<div class="rentArt">
 ${photo(rooms[1][0],'Светлая кухня с обеденным столом у окна')}
 <div class="rentNote">Визуализация интерьера. Мебель можно заказать отдельно.</div>
 </div>
 <div class="rentCopy">${tag('Доверительное управление')}
 <h2>${choose('Сдавать квартиру у моря','Квартира под аренду','Ваш дом у моря можно сдавать')}</h2>
 <p class="rentIntro">От дома до набережной около пяти минут пешком. Для будущих жильцов это возможность начинать день у воды. А вы можете сдавать квартиру, даже если живёте в другом городе.</p>
 <div class="rentStep"><h3>Ключи от квартиры с отделкой</h3><p>После приёмки можно сразу заняться обстановкой. Чистовая отделка входит в цену. Мебель вы выбираете сами или заказываете у застройщика.</p></div>
 <div class="rentStep"><h3>Кому доверить аренду</h3><p>«Садовое кольцо» предлагает передать квартиру в доверительное управление для сдачи в аренду. До заключения договора уточните комиссию, кто ищет жильцов и как вы будете получать отчёты.</p></div>
 <div class="rentActions">${btn('rentalLead','Обсудить покупку для аренды','pill')}${jump('plans','К квартирам','line')}</div></div>`
}
function faq(){
 const items=[
 ['online','Нужно ли приезжать в Мариуполь для покупки?',`Нет. Выбрать и забронировать квартиру можно из другого города. Застройщик поможет оформить электронную подпись для договора участия в долевом строительстве и передаст подписанный договор в Росреестр. В офис продаж приезжать не нужно. Если берёте ипотеку, заранее уточните у банка, можно ли подписать кредитные документы онлайн.`],
 ['keys','А как принять квартиру и получить ключи?', 'Приёмка проходит после завершения строительства. Это отдельный этап. Если не сможете приехать, заранее уточните у застройщика, как организовать осмотр и какие документы понадобятся вашему представителю.'],
 ['rent','Можно ли сдавать квартиру, живя в другом городе?',`Да. Вы можете сдавать её самостоятельно или обсудить с застройщиком доверительное управление. Услуги и расходы зависят от договора. ${jump('rental','Подробнее о сдаче в аренду','line')}`],
 ['date','Когда сдают дом?', 'Завершение строительства запланировано на IV квартал 2027 года. Срок передачи ключей указан отдельно — до 30 июня 2028 года. Проверьте дату в своём договоре.'],
 ['included','Что уже входит в цену?', 'Во всех квартирах предусмотрена чистовая отделка. Кухонный гарнитур и мебель на визуализациях показывают пример обстановки.'],
 ['docs','Где посмотреть документы?',`Проектная декларация и сведения о застройщике опубликованы <a class="line" target="_blank" rel="noopener" href="${docs}">на наш.дом.рф</a>.`]
 ]
 return `<div>${tag('О проекте')}<h2>Перед покупкой</h2><p class="faqIntro">Выбрать квартиру и подписать договор можно из своего города. Ехать в офис продаж для этого не нужно.</p>${btn('remoteLead','Обсудить покупку онлайн','line')}</div><div class="answers">${items.map(([id,q,a])=>`<details id="question-${id}" name="buying"><summary>${q}</summary><p>${a}</p></details>`).join('')}</div>`
}
document.addEventListener('toggle',event=>{
 const item=event.target
 if(!item.matches?.('details[name="buying"]')||!item.open)return
 $$('#faq details[open]').forEach(other=>{if(other!==item)other.open=false})
},true)

function budgetField(id){return `<select id="${id}" aria-label="Бюджет">${[20,8,10,12,16].map(n=>`<option value="${n}" ${budget==n?'selected':''}>${n===20?(id==='budget'?'Любой бюджет':'Любой'):'до '+n+' млн ₽'}</option>`).join('')}</select>`}
function list(){return flats.filter(f=>(!favoritesOnly||likes.has(f.number))&&(filter<0||f.bedrooms===filter)&&f.price_rub<=budget*1e6&&f.floor>=floorMin&&(!exactFloor||exactFloor===f.floor)&&(!seaOnly||byView(f,+seaOnly))).sort((a,b)=>a[sorted]-b[sorted])}





function results(){let a=list();return `<div class="count">Найдено · ${a.length} ${btn('reset','Сбросить фильтры','line')}</div><div class="cards">${a.slice(0,size).map(card).join('')||`<p>${favoritesOnly?'В этой подборке нет сохранённых квартир. Нажмите на сердце в каталоге, чтобы добавить квартиру.':'Таких квартир нет. Измените бюджет или этаж.'}</p>`}</div>${a.length>size?btn('more','Показать ещё','pill more'):''}`}



function show(html,cls=''){closeDeck();dlg.className=cls;dlg.setAttribute('aria-label',cls==='navdlg'?'Меню сайта':cls==='light'?'Просмотр изображения':'Дом у моря');$('article').innerHTML=html;if(!dlg.open)dlg.showModal();else{const icon=dlg.querySelector(".close svg");if(icon)icon.replaceWith(icon.cloneNode(true))}dlg.scrollTop=0}


const sections={rental,about,place:locationPart,finish,gallery:album,plans,pricing,progress,developer,faq,contacts}
function init(){
  coverDeck?.destroy();galleryDeck?.destroy();roomDeck?.destroy()
  body.dataset.theme=v;scene=0
  if(!$('#top')) $('main').innerHTML=header()+cover()+order().map(id=>`<section id="${id}">${sections[id]()}</section>`).join('')
  initDecks()
  $('.menu').setAttribute('aria-label','Меню')
  syncHead()
}
function syncHead(){
 const anchor=$('.upsea')
 const limit=document.documentElement?.scrollHeight-innerHeight
 if(limit>0){
 const visible=scrollY>innerHeight*.72 && $('footer').getBoundingClientRect().top>=innerHeight
 anchor.style.setProperty('--remaining',String(Math.max(0,100-scrollY/limit*100)))
 if(anchor.classList.contains('visible')!==visible){
 anchor.tabIndex=visible?0:-1
 anchor.classList.toggle('visible',visible)
 }
 }
 $('header').classList.toggle('scrolled',scrollY>45)
 const k=$$('section').filter(el=>el.getBoundingClientRect().top<=innerHeight*.39).pop()?.id
 $$('nav a').forEach(l=>l.classList.toggle('here',l.hash==='#'+k))
}
function go(k){if(dlg.open)dlg.close();if(k==='top'){$('header .brand').focus({preventScroll:true})}$('#'+k).scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})}
function updateList(){size=6;repaint('plans');if(v===2){$$('.quick [data-do=quick]').forEach(b=>b.classList.toggle('on',+b.dataset.id===filter));$('#quickbudget').value=budget}}
const flat=n=>flats.find(f=>f.number===n)
function act(a,n=0){
 switch(a){
 case 'close':dlg.close();break
 case 'menu':menu();break
 case 'remoteInfo':$('#question-online').open=true;go('question-online');break
 case 'editContact':presentContact(lastRequest.type,lastRequest.number);break
 case 'privacy':window.openSeaPreferences();break
 case 'toggleFilters':detailsOpen=!detailsOpen;repaint('plans');break
 case 'saved':favoritesOnly=!favoritesOnly;updateList();break
 case 'fav':likes.has(n)?likes.delete(n):likes.add(n);repaint('plans');if(dlg.open)$$('dialog .save').filter(b=>+b.dataset.id===n).forEach(b=>b.outerHTML=taste(flat(n)));break
 case 'largePlan':lightbox(selected.plans.map(p=>[p.local_path,({furnished:'С мебелью',unfurnished:'Без мебели',floor:'На этаже'})[p.type],selection()]),face);break
 case 'backplan':openFlat(selected,li);break
 case 'program':setMode(n);break
 case 'autofill':auto=true;repaint('pricing');break
 case 'rateChoice':$('#rate').value=n;adjust($('#rate'));break
 case 'pdf':calcPDF($('[data-do=pdf]'));break
 case 'choose':intent=true;repaint('plans');go('plans');break
 case 'angle':galleryDeck.go(n);break

 case 'scene':coverDeck.go(scene+n);break
 case 'mortgage':
 if(selected.number!==n)auto=true
 selected=flat(n)
 if(method===2&&!intent)setMode(0);else repaint('pricing')
 if(dlg.open)dlg.close();intent=false;repaint('plans');$('.chosen').scrollIntoView({block:'center',behavior:reduced()?'instant':'smooth'});break
 case 'askFlat':act('flatlead',n);break
 case 'rentalLead':case 'remoteLead':case 'offer':case 'flatlead':case 'lead':presentContact(a,n);break
 case 'compare':compareHomes();break

 case 'incl':show(`${tag('Во всех квартирах')}<h3>Чистовая отделка</h3>${rooms.map(([s,t,d],i)=>btn('viewroom',photo(s)+'<span><b>'+t+'</b><p>'+d+'</p></span>','row',i)).join('')}<small>Мебель в комплектацию не входит. Можно заказать отдельно.</small>`,'notes');break
 case 'viewroom':dlg.close();go('finish')
 case 'selectroom':roomDeck.go(n);break
 case 'roomphoto':lightbox(rooms,room);break
 case 'dest':case 'journey':point=a==='dest'?n:(point+n+4)%4;repaint('place');if(innerWidth<=700&&$('#journey').getBoundingClientRect().bottom>innerHeight-65) $('.near').scrollIntoView({block:'center',behavior:'smooth'});break
 case 'slide':galleryDeck.go(g+n);break
 case 'gallery':lightbox(gallery,n);break
 case 'light':lightDeck?.go(li+n);break
 case 'time':case 'month':month=a==='time'?n:(month+n+months.length)%months.length;shot=0;repaint('progress');break
 case 'thumb':shot=n;repaint('progress',n);break
 case 'shot':let l=albums[months[month]].length;shot=(shot+n+l)%l;repaint('progress');break
 case 'build':lightbox(albums[months[month]],shot);break
 case 'pickFloor':floorMin=2;exactFloor=n;updateList();break
 case 'sea':seaOnly=!seaOnly;updateList();break
 case 'reset':seaOnly=false;exactFloor=0;favoritesOnly=false;filter=-1;budget=20;floorMin=2;sorted='price_rub';updateList();break
 case 'quick':case 'filter':filter=n;updateList();break
 case 'match':favoritesOnly=false;seaOnly=false;exactFloor=0;floorMin=2;updateList();go('plans');break
 case 'more':size+=6;$('#results').innerHTML=results();break
 case 'flat':if(selected.number!==n)auto=true;openFlat(flat(n));repaint('pricing');break
 case 'drawing':openFlat(selected,n);break
 case 'payment':if(dlg.open)dlg.close();intent=false;repaint('plans');go('pricing');break
 }}
document.addEventListener('click',e=>{let b=e.target.closest('button,a');if(!b)return;if(b.hash&&b.getAttribute('href')?.startsWith('#')){e.preventDefault();go(b.hash.slice(1));return}if(b.dataset.do)act(b.dataset.do,+b.dataset.id)})
// The preview keeps a draft in this page only. Nothing leaves the form.
const draft={name:'',phone:''}
let lastRequest={type:'lead',number:0}
function digitsOnly(s){return String(s).replace(/\D/g,'')}
function localNumber(raw){
 let s=digitsOnly(raw)
 if(/^\s*\+7/.test(raw)||(/^[78]/.test(s)&&(s.length===11||s.length===1)))s=s.slice(1)
 return s.slice(0,10)
}
function maskPhone(d){
 d=digitsOnly(d).slice(0,10)
 if(!d)return ''
 let result='+7 ('+d.slice(0,3)
 if(d.length>=3)result+=') '
 if(d.length>3)result+=d.slice(3,6)
 if(d.length>6)result+='-'+d.slice(6,8)
 if(d.length>8)result+='-'+d.slice(8)
 return result
}
function afterDigit(value,count){
 if(!value)return 0
 if(count===0)return Math.min(4,value.length)
 let seen=0,i=2
 for(;i<value.length&&seen<count;i++)if(/\d/.test(value[i]))seen++
 while(i<value.length&&!/\d/.test(value[i]))i++
 return i
}
function commitPhone(el,local,caret=local.length,prefix=false){
 draft.phone=maskPhone(local)||(prefix?'+7 (':'')
 el.value=draft.phone
 const i=afterDigit(el.value,caret)
 el.setSelectionRange(i,i)
}
function digitRange(el){
 const offset=el.value.startsWith('+7')?1:0
 return [el.selectionStart,el.selectionEnd].map(x=>Math.max(0,digitsOnly(el.value.slice(0,x)).length-offset))
}
function formatInput(el){
 const raw=el.value
 if(digitsOnly(raw).length>11||digitsOnly(raw).length===11&&!/^[78]/.test(digitsOnly(raw))){commitPhone(el,'');return}
 const local=localNumber(raw)
 const pos=digitsOnly(raw.slice(0,el.selectionStart)).length
 const prefix=digitsOnly(raw).length===1&&/^[78]$/.test(digitsOnly(raw))
 const country=/^\s*\+7/.test(raw)||prefix||(/^[78]/.test(digitsOnly(raw))&&digitsOnly(raw).length===11)
 commitPhone(el,local,Math.max(0,pos-(country?1:0)),prefix)
}
function editPhone(el,inputType,text){
 let digits=localNumber(el.value)
 let [a,b]=digitRange(el)
 const all=el.selectionStart===0&&el.selectionEnd===el.value.length
 if(inputType.startsWith('delete')){
 if(a===b&&!all){
 if(inputType==='deleteContentForward')b++
 else a=Math.max(0,a-1)
 }
 commitPhone(el,all?'':digits.slice(0,a)+digits.slice(b),a)
 return
 }
 const raw=digitsOnly(text)
 if(!raw)return
 if(raw.length>=10){
 if(raw.length>11||raw.length===11&&!/^[78]/.test(raw)){
 commitPhone(el,'')
 return
 }
 const local=localNumber(text)
 commitPhone(el,local)
 return
 }
 if((!el.value||all)&&/^[78]$/.test(raw)){commitPhone(el,'',0,true);return}
 const inserted=raw.slice(0,10-digits.length+(b-a))
 commitPhone(el,digits.slice(0,a)+inserted+digits.slice(b),a+inserted.length)
}
function presentContact(type,number){
 lastRequest={type,number}
 const apartment=type==='flatlead'?flat(number):selected
 const heading={lead:'Оставить заявку',flatlead:'Уточнить наличие',offer:'Обсудить расчёт',rentalLead:'Покупка для аренды',remoteLead:'Покупка онлайн'}[type]
 const copy={
 lead:'Расскажите, как с вами связаться. Поможем выбрать квартиру или договоримся о просмотре.',
 flatlead:'Проверим, свободна ли квартира, и уточним цену у застройщика.',
 offer:'Обсудим ваш расчёт и доступные способы покупки.',
 rentalLead:'Подберём планировки и расскажем, что уточнить о меблировке и доверительном управлении.',
 remoteLead:'Разберём, как выбрать и забронировать квартиру из другого города и подписать договор удалённо.'
 }
 const details=type==='flatlead'||type==='offer'?`<div class="requestInfo">Квартира № ${apartment.number} · ${area(apartment)} · ${money(apartment.price_rub)}${type==='offer'?'<br>'+quote():''}</div>`:''
 const src=type==='rentalLead'?rooms[0][0]:choose(sunset,arch,coast)
 show(`<div class="requestView">${photo(src,'')}<div><div class="brand">${seaBrand}</div><span>Мариуполь<br>пр. Адмирала Лунина, 25</span></div></div>
 <div class="requestBody">${tag('Агентство недвижимости «Яра»')}<h3 id="contactTitle">${heading}</h3>
 <p class="requestText">${copy[type]}</p>${details}
 <form id="requestForm" novalidate>
 <label for="contactName">Ваше имя</label>
 <input id="contactName" autocomplete="name" placeholder="Как к вам обращаться?" maxlength="80" required aria-describedby="nameError">
 <small class="validation" id="nameError" hidden>Укажите имя</small>
 <label for="contactPhone">Телефон</label>
 <input id="contactPhone" inputmode="tel" type="tel" autocomplete="tel" placeholder="+7 (___) ___-__-__" required aria-describedby="phoneError">
 <small class="validation" id="phoneError" hidden>Введите 10 цифр после +7</small>
 <label class="agreement"><input type="checkbox" required id="contactOK" aria-describedby="consentError"><span>Даю <a href="consent-personal-data.html" target="_blank" rel="noopener">согласие на обработку персональных данных</a></span></label>
 <small class="validation" id="consentError" hidden>Подтвердите согласие</small>
 <button type="submit" class="checkRequest">Проверить заявку</button>
 <small class="demoNote">Предпросмотр. Данные не отправляются.</small></form></div>`,'request')
 dlg.setAttribute('aria-label',heading)
 const form=$('#requestForm'),name=$('#contactName'),phone=$('#contactPhone'),consent=$('#contactOK')
 name.value=draft.name
 phone.value=draft.phone
 const fields=[[name,'nameError',()=>!!name.value.trim()],[phone,'phoneError',()=>/^\+7 \(\d{3}\) \d{3}-\d{2}-\d{2}$/.test(phone.value)],[consent,'consentError',()=>consent.checked]]
 function check([input,error,valid]){
 const ok=valid()
 $('#'+error).hidden=ok
 input.setAttribute('aria-invalid',String(!ok))
 return ok
 }
 function clear(input){const field=fields.find(row=>row[0]===input);if(field&&input.getAttribute('aria-invalid')==='true')check(field)}
 name.addEventListener('input',()=>{draft.name=name.value;clear(name)})
 phone.addEventListener('beforeinput',e=>{
 if(!e.cancelable||e.isComposing)return
 if(['deleteContentBackward','deleteContentForward','deleteByCut'].includes(e.inputType)||(e.inputType==='insertText'&&e.data!=null)){
 e.preventDefault();editPhone(phone,e.inputType,e.data||'');clear(phone)
 }
 })
 phone.addEventListener('paste',e=>{
 const pasted=e.clipboardData?.getData('text')
 if(!pasted)return
 e.preventDefault();editPhone(phone,'paste',pasted);clear(phone)
 })
 phone.addEventListener('input',()=>{formatInput(phone);clear(phone)})
 consent.addEventListener('change',()=>clear(consent))
 form.addEventListener('submit',event=>{
 event.preventDefault()
 draft.name=name.value
 formatInput(phone)
 const invalid=fields.filter(row=>!check(row))
 if(invalid.length){invalid[0][0].focus();return}
 $('.requestBody').innerHTML=`${tag('Предпросмотр')}<h3 tabindex="-1">Заявка проверена</h3><p class="requestText">Поля заполнены. Заявка не отправлена.</p>${btn('editContact','Вернуться к форме','checkRequest')}`
 $('.requestBody h3').focus()
 })
}

document.addEventListener('change',e=>{
 const {id,value:x,checked}=e.target
 switch(id){
 case 'budget':case 'quickbudget':budget=+x;updateList();break
 case 'level':exactFloor=+x;updateList();break
 case 'seaview':seaOnly=+x;updateList();break
 case 'sort':sorted=x;updateList();break
 case 'enablecapital':
  capOpen=checked
  $('#capitalFields').hidden=!checked
  if(!checked){capital=0;$('#capital').value=''}
  refreshMath()
  break
 }
})
dlg.addEventListener('click',e=>{if(e.target===dlg&&e.clientX<dlg.getBoundingClientRect().left)dlg.close()})

document.addEventListener('input',e=>adjust(e.target))
document.addEventListener('keydown',e=>{if(e.target.matches('input,select,textarea'))return;if(!e.defaultPrevented&&dlg.open&&dlg.className==='light'&&['ArrowRight','ArrowLeft'].includes(e.key))act('light',e.key==='ArrowRight'?1:-1)})
let start
document.addEventListener('touchstart',e=>{start=e.touches[0]},{passive:true})
document.addEventListener('touchend',e=>{let k=e.target.closest('[data-swipe]')?.dataset.swipe;if(!start||!k)return;let t=e.changedTouches[0],x=t.clientX-start.clientX;if(Math.abs(x)>55&&Math.abs(x)>1.4*Math.abs(t.clientY-start.clientY))act(k,x<0?1:-1);start=null},{passive:true})
addEventListener('scroll',syncHead,{passive:true})
addEventListener('resize',syncHead,{passive:true})
if(typeof ResizeObserver!=='undefined')new ResizeObserver(syncHead).observe($('main'))
init()
if(window.location?.hash==='#remote')act('remoteInfo')

document.addEventListener('pointermove',e=>{
 const b=e.target.closest('button.tide')
 if(b && e.pointerType==='mouse') b.style.setProperty('--x',100*(e.clientX-b.getBoundingClientRect().left)/b.offsetWidth+'%')
})
