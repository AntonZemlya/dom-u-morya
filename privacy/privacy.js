import {privacyConfig as c} from './config.js';
import {createConsentController,createAnalyticsLifecycle,deploymentBlockers,safePage} from './core.js';
import {createMetricaAdapter,createReceiptAdapter} from './metrica.js';
// Keep the approved consent HTML intact. Enhance only its legacy navigation.
const consentHeader=document.querySelector('body.legal-page header#site-header .header-bar');
if(consentHeader) consentHeader.parentElement.outerHTML=`<header id="site-header"><a class="brand logo-link" href="/" aria-label="ЖК Дом у моря"><svg class="seaMark" viewBox="0 0 64 52" fill="none" aria-hidden="true">
 <g stroke="currentColor" stroke-width="1.55" stroke-linejoin="round" stroke-linecap="round">
 <path d="M14 37a22 22 0 1 1 36-2" stroke="#f3d9aa"/>
 <path d="M22 36V20l11-9 5 5v21M26 36V17m4 20V14m3-3v27m5-12 5 4v9"/>
 </g>
 <path fill="currentColor" d="M0 44Q14 32 34 40T64 40Q53 51 32 44T0 44ZM4 47Q14 39 31 46T56 47Q47 55 30 49T4 47Z"/>
</svg><span class="seaName"><span class="seaTitle">Дом у моря</span><i aria-hidden="true"></i><small>Жилой комплекс</small></span></a><a class="header-cta" href="/">На главную</a></header>`;
const consentFooter=document.querySelector('body.legal-page footer.finale-footer');
if(consentFooter) consentFooter.outerHTML=`<footer><a class="footer-brand" href="/">© 2026 ЖК «Дом у моря»</a><a href="mailto:info@anyara.ru">info@anyara.ru</a><a href="tel:+79529568875">+7 (952) 956-88-75</a><button type="button" data-privacy-settings>Настройки аналитики</button><small>Информация не является публичной офертой</small></footer>`;
const deploymentOff=deploymentBlockers(c,location.hostname).length>0;
const controller=createConsentController({config:c,storage:{getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v)},onChange:()=>sync()});
// Snapshot authored IDs before any visitor input or third-party code can change the DOM.
const anchors=[...document.querySelectorAll('[id]')].map(el=>el.id);
const page=()=>safePage(location,c.siteOrigin,{referrer:document.referrer,anchors});
const lifecycle=createAnalyticsLifecycle({config:c,host:location.hostname,controller,adapter:createMetricaAdapter({window,document,config:c,page}),evidence:createReceiptAdapter(window.fetch.bind(window),c.receiptEndpoint),page});
// No extra pageview on anchor navigation. Stop if a later fragment is unsafe.
addEventListener('hashchange',()=>{if(!page())lifecycle.stop();});
const banner=document.createElement('aside');banner.className='privacy-banner privacy-card';banner.id='cookie-banner';banner.hidden=true;
banner.setAttribute('aria-labelledby','privacy-banner-title');
const analyticsCopy=(titleId)=>`
 <img class="privacy-banner-icon" src="/assets/analytics-icon.svg" width="48" height="48" alt="">
 <div class="privacy-banner-copy">
  <div role="heading" aria-level="3" class="privacy-title" id="${titleId}">Аналитика</div>
  <p>Разрешить Яндекс Метрике вести статистику посещений?<br><a href="/consent-analytics.html">Подробнее об аналитике</a>.</p>
 </div>
`;
banner.innerHTML=`${analyticsCopy("privacy-banner-title")}
 <div class="privacy-actions">
  <button type="button" class="privacy-action" id="cookie-accept" data-privacy-choice="granted">Разрешить</button>
  <button type="button" class="privacy-action" id="cookie-decline" data-privacy-choice="denied">Отклонить</button>
 </div>`;
document.body.append(banner);
const settings=document.createElement('dialog');settings.id='privacy-settings';settings.className='privacy-settings';settings.setAttribute('data-simple-overlay','');settings.setAttribute('aria-labelledby','privacy-title');
settings.innerHTML=`
 <button type="button" class="privacy-close" aria-label="Закрыть настройки аналитики"><svg aria-hidden="true" viewBox="0 0 44 44" fill="none" stroke-linecap="round"><circle cx="22" cy="22" r="20" stroke="#efcf90" stroke-dasharray="31 31.832" stroke-width="1.25"/><path d="M15.5 15.5L28.5 28.5"/><path d="M28.5 15.5L15.5 28.5"/></svg></button>
 <svg aria-hidden="true" viewBox="0 0 36 36" width="36" height="36" stroke="currentColor" fill="none" stroke-width="1.7" stroke-linecap="round"><path d="M7 22V14m7 6V7m7 11V12m7 6V4M3 26q4-3 8 0t8 0 8 0 7 0M8 31q4-3 8 0t8 0 6 0"/></svg>
 <div role="heading" aria-level="3" class="privacy-title" id="privacy-title">Настройки аналитики</div>
 <p role="status" data-privacy-status></p>
 <p>Сайт работает и без Метрики. Выбор можно изменить внизу любой страницы. <a href="/consent-analytics.html" target="_blank" rel="noopener">Какие данные собираются</a></p>
 <p>Браузер запоминает ваш выбор на срок до 180 дней.</p>
 <div class="privacy-actions">
  <button type="button" class="privacy-action" data-privacy-save>Разрешить</button>
  <button type="button" class="privacy-action" data-privacy-deny>Отклонить</button>
 </div>`;
document.body.append(settings);let opener=null,pageY=0;
function modalActive(){return !!document.querySelector('dialog[open]:not(#privacy-settings)')||document.querySelector('.menu-toggle')?.getAttribute('aria-expanded')==='true';}
function updateBannerOffset(){
 if(banner.hidden)return;
 const trigger=document.querySelector('footer [data-privacy-settings]');
 if(trigger){
  const rect=trigger.getBoundingClientRect();
  const lift=rect.bottom>0 && rect.top<innerHeight ? Math.min(innerHeight-rect.top+12,innerHeight/2) : 0;
  banner.style.setProperty('--settings-clearance',lift+'px');
 }
 const offset=Math.ceil(banner.getBoundingClientRect().height+parseFloat(getComputedStyle(banner).bottom));
 document.documentElement.style.setProperty('--privacy-banner-offset',`${offset}px`);
}
addEventListener('scroll',updateBannerOffset,{passive:true});
addEventListener('resize',updateBannerOffset);
function updateBanner(){banner.hidden=controller.state!=='unknown'||settings.open||modalActive();document.getElementById('scroll-top-btn')?.classList.toggle('no-cookie-banner',banner.hidden);updateBannerOffset();}
new ResizeObserver(updateBannerOffset).observe(banner);
let expiryTimer;
function sync(){clearTimeout(expiryTimer);if(controller.record)expiryTimer=setTimeout(()=>controller.refresh(),Math.min(2147483647,Math.max(1,controller.record.expiry-Date.now())));
 const updateSettings=()=>{
  const withdrawing=controller.record?.operation==='withdraw';
  const granted=controller.state==='granted';
  const allow=settings.querySelector('[data-privacy-save]');
  allow.disabled=withdrawing;
  allow.setAttribute('aria-pressed',String(granted));
  settings.querySelector('[data-privacy-status]').textContent=withdrawing
   ? 'Аналитика отключена. Ждём подтверждения отзыва.'
   : !controller.storageAvailable ? 'Не удалось сохранить выбор. Аналитика отключена.'
   : granted ? (deploymentOff ? 'Разрешение сохранено. Счётчик отключён.' : lifecycle.active ? 'Аналитика включена.' : 'Разрешение сохранено. Аналитика недоступна.')
   : controller.state==='unknown' ? 'Вы ещё не сделали выбор.' : 'Аналитика отключена.';
 };
 updateSettings();
 void lifecycle.sync().then(updateSettings,updateSettings);
 updateBanner();
}
function restorePrivacyFocus(){updateBanner();const target=opener?.getClientRects().length?opener:document.querySelector('.logo-link');target?.focus({preventScroll:true});}
function close(){settings.close();scrollTo({top:pageY,behavior:'instant'});restorePrivacyFocus();}
function open(from){if(settings.open||modalActive())return;opener=from;pageY=scrollY;settings.showModal();settings.scrollTop=0;updateBanner();settings.querySelector('.privacy-close').focus();sync();}
// Fixed payload-free events; never read form fields or forward IDs/calculation values.
document.addEventListener('click',e=>{
 const a=e.target instanceof Element?e.target.closest('a[href]'):null;
 if(!a)return;
 if(a.getAttribute('href')==='tel:+79529568875')lifecycle.emit('phone_click');
 if(a.getAttribute('href')==='mailto:info@anyara.ru')lifecycle.emit('email_click');
});
// Only actual interactions after consent. Never forward field values.
const recorded=new Set();
function firstGoal(goal){
 if(!recorded.has(goal)&&lifecycle.emit(goal))recorded.add(goal);
}
document.addEventListener('input',event=>{
 if(!event.isTrusted)return;
 if(event.target.matches('#requestForm :is(#contactName,#contactPhone),#request-form :is(#name-input,#phone-input,#email-input)')&&event.target.value.trim())firstGoal('lead_form_start');
 if(event.target.matches('#pricing input,#price-range,#down-range,#term-range,#rate-range'))firstGoal('mortgage_engaged');
},true);
// The masked phone field handles digit insertion before the native input event.
document.addEventListener('beforeinput',event=>{
 if(event.isTrusted&&event.target.matches('#contactPhone')&&event.inputType==='insertText'&&/\d/.test(event.data||''))firstGoal('lead_form_start');
},true);
// Capture before the calculator replaces the clicked button.
document.addEventListener('click',event=>{
 if(event.isTrusted&&event.target.closest('#pricing button[data-do=program],#pricing button[data-do=rateChoice],#pricing button[data-do=autofill],[data-mortgage-program],#down-auto'))firstGoal('mortgage_engaged');
},true);
document.addEventListener('dom:mortgage-discuss',()=>lifecycle.emit('mortgage_discuss'));
for(const [dom,goal] of [['dom:lead-accepted','lead_accepted'],['dom:pdf-download','pdf_download'],['dom:plan-open','plan_open']])document.addEventListener(dom,()=>lifecycle.emit(goal));
document.addEventListener('click',e=>{const target=e.target.closest('[data-privacy-settings]');if(target){e.preventDefault();open(target);}const choice=e.target.closest('[data-privacy-choice]');if(choice){controller.choose(choice.dataset.privacyChoice);}});
settings.querySelector('.privacy-close').addEventListener('click',close);settings.addEventListener('cancel',e=>{e.preventDefault();close();});
settings.querySelector('[data-privacy-save]').addEventListener('click',()=>{if(controller.choose('granted'))close();});
settings.querySelector('[data-privacy-deny]').addEventListener('click',()=>{
 if(controller.choose(controller.state==='granted'?'withdrawn':'denied'))close();
});
settings.addEventListener('keydown',e=>{if(e.key!=='Tab')return;const all=[...settings.querySelectorAll('button,input,a[href],summary')].filter(el=>!el.disabled&&el.getClientRects().length),first=all[0],last=all.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}});
new MutationObserver(updateBanner).observe(document.body,{subtree:true,attributes:true,attributeFilter:['open','aria-expanded']});
addEventListener('storage',e=>{if(e.key===c.preferenceKey||e.key===null){controller.refresh();}});
// Normal cross-page navigation must preserve consented analytics cookies;
// browser unload stops this document. Explicit denial/withdrawal still destroys the counter.
addEventListener('online',()=>controller.refresh());
addEventListener('pageshow',()=>{controller.refresh();});
document.addEventListener('visibilitychange',()=>{controller.refresh();});
// Expiry timer, foreground refresh and every emission all fail closed. No timer implies acceptance.
sync();


// Pointer activation and Escape restore focus without painting a keyboard ring.
document.addEventListener('pointerdown',()=>document.documentElement.removeAttribute('data-key-nav'),true)
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'||e.key==='Tab'||e.key.startsWith('Arrow'))
  document.documentElement.toggleAttribute('data-key-nav',e.key!=='Escape')
},true)
