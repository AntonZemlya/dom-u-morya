/* Shared by static generation and browser rendering. Data lives in data/apartments.json. */
(function(root){
  'use strict';
  const labels=['Студия','1 спальня','2 спальни','3 спальни'];
  const keys=['studio','1k','2k','3k'];
  const views={furnished:'С мебелью',unfurnished:'Без мебели',floor:'На этаже'};
  const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const rub=n=>Math.round(n).toLocaleString('ru-RU')+' ₽';
  const number=n=>n.toLocaleString('ru-RU');
  function planAlt(p,view){
    const type=p.bedrooms===0?'студия':p.bedrooms===1?'квартира с 1 спальней':`квартира с ${p.bedrooms} спальнями`;
    const kind=view==='floor'?'Расположение на этаже':view==='unfurnished'?'Планировка без мебели':'Планировка с мебелью';
    return `${kind} — ${type} № ${p.number}, ${number(p.area_m2)} м², ${p.floor}-й этаж ЖК «Дом у моря»`;
  }
  function plans(data){return data.map(a=>({...a,category:keys[a.bedrooms],title:labels[a.bedrooms]+' № '+a.number,price:a.price_rub,meta:`${number(a.area_m2)} м² · ${a.floor} этаж из ${a.floors_total} · корпус ${a.building}, секция ${a.section} · ID ${a.id}`}));}
  function categories(list){return keys.map((key,i)=>{const lots=list.filter(a=>a.category===key),areas=lots.map(a=>a.area_m2),min=Math.min(...areas),max=Math.max(...areas);if(!lots.length)return null;return {key,title:i?labels[i]:'Студии',count:lots.length,price:'от '+rub(Math.min(...lots.map(a=>a.price))),area:(min===max?number(min):number(min)+'–'+number(max))+' м²'+(lots.every(lot=>lot.finishing==='Чистовая отделка')?' · чистовая отделка':'')};}).filter(Boolean);}
  const previewPath=asset=>asset.local_path.replace(/\.svg$/,'.preview.webp');
  const availabilityLabels = {InStock:'В продаже', SoldOut:'Продана', OutOfStock:'Недоступна'};
  const displayDate = iso => iso.split('-').reverse().join('.');
  function card(p,view='furnished',rpmSnapshot=false){
    const asset=p.plans.find(x=>x.type===view) || p.plans[0];
    view=asset.type;
    const availability = availabilityLabels[p.developer_availability];
    const status = availability
      ? `<p>${availability}</p>`
      : '<p>Наличие требует уточнения.</p>';
    return `<article class="card card-hover" data-lot-id="${p.id}" data-layout="${p.plan_group_id}">
      <div class="card-heading"><div class="plan-title">${esc(p.title)}</div><span class="card-edition">Корпус ${esc(p.building)}</span></div>
      <a class="plan-thumb" href="${esc(asset.local_path)}" data-action="open-plan-image" data-id="${p.id}" aria-label="Открыть схему: ${esc(p.title)}"><img src="${esc(previewPath(asset))}" width="400" height="300" loading="lazy" decoding="async" alt="${rpmSnapshot ? esc(p.title)+' — '+views[view] : esc(planAlt(p,view))}"><span class="plan-thumb-label">Рассмотреть планировку</span></a>
      <div class="plan-variants" aria-label="Вид схемы квартиры № ${p.number}">${p.plans.map(({type,local_path})=>`<a href="${esc(local_path)}" data-plan-view="${type}" data-id="${p.id}" role="button" aria-pressed="${view===type}">${views[type]}</a>`).join('')}</div>
      <div class="card-facts"><div class="plan-meta"><strong>${number(p.area_m2)} <small>м²</small></strong><span>${p.floor} этаж из ${p.floors_total}</span></div><div class="plan-price">${rub(p.price)}</div></div>
      <details class="lot-details"><summary>О квартире</summary><p>Корпус ${esc(p.building)}, секция ${esc(p.section)} · ID ${p.id}</p><p>${p.features.map(esc).join(' · ')}</p><p>${rub(p.price_per_m2_rub)} / м²</p>${status}</details>
      <div class="plan-links"><a href="#contact" data-action="ask-plan" data-id="${p.id}">Уточнить наличие</a><a href="#calculator" class="plan-link-calc link-hover-gold" data-action="calc-here" data-id="${p.id}">Рассчитать ипотеку</a></div></article>`;
  }
  function photo(m,index,mode,month=''){return `<a class="gallery-item" href="${esc(m.src)}" data-action="open-${mode}-image" data-index="${index}"${month?` data-month="${month}"`:''} aria-label="Открыть: ${esc(m.title)}"><img src="${esc(m.src)}" srcset="${esc(m.srcset)}" sizes="${mode==='construction'&&index===0?'(max-width:600px) 90vw, 1000px':'(max-width:600px) 90vw, (max-width:1000px) 45vw, 620px'}" width="${m.width}" height="${m.height}" loading="lazy" decoding="async" alt="${esc(m.title)}"><span class="gallery-item-label">${esc(m.title)}</span></a>`;}
  // One calculator contract for generated HTML and live interactions.
  const mortgagePrograms = {
    regional: {title:'Льготная ипотека 2%', rate:2, minDown:10, limit:6000000},
    family: {title:'Семейная ипотека 6%', rate:6, minDown:20, limit:12000000},
  };
  const downRange = {min:10, max:70, step:1};
  function minimumDownPayment(price, program, range=downRange){
    const min=Math.max(range.min, program?.minDown || range.min);
    const required=Math.max(min, program ? 100*(price-program.limit)/price : min);
    const aligned=min+Math.ceil((required-min)/range.step-1e-10)*range.step;
    const max=min+Math.floor((range.max-min)/range.step)*range.step;
    return {value:Math.min(max, aligned), feasible:aligned<=max};
  }
  const api={planAlt,labels,displayDate,keys,views,esc,rub,previewPath,plans,categories,card,photo,mortgagePrograms,downRange,minimumDownPayment};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ContentModel=api;
})(typeof window==='undefined'?globalThis:window);
