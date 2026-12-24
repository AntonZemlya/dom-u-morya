(()=>{
 const key='sea.preview.statistics.1'
 const read=()=>{try{const p=JSON.parse(localStorage.getItem(key));if(p?.until>Date.now()&&['yes','no'].includes(p.value))return p.value}catch{}return ''}
 let value=read()
 const banner=document.createElement('div'),dialog=document.createElement('dialog')
 banner.className='seaChoice firstChoice'
 banner.setAttribute('role','region')
 banner.setAttribute('aria-label','Аналитика посещений')
 dialog.className='seaChoice choicePanel'
 dialog.setAttribute('aria-labelledby','choiceTitle')
 const deco='<svg aria-hidden="true" viewBox="0 0 36 36" width="36" height="36" stroke="currentColor" fill="none" stroke-width="1.7" stroke-linecap="round"><path d="M7 22V14m7 6V7m7 11V12m7 6V4M3 26q4-3 8 0t8 0 8 0 7 0M8 31q4-3 8 0t8 0 6 0"/></svg>'
 const link='<a href="consent-analytics.html" target="_blank" rel="noopener">Какие данные собираются</a>'
 const buttons='<div class="seaChoices"><button data-pick="yes">Разрешить</button><button data-pick="no">Отклонить</button></div>'
 banner.innerHTML=deco+'<div><strong>Разрешить аналитику?</strong><p>Яндекс Метрика помогает понять, какие разделы вам интересны. '+link+'</p></div>'+buttons
 dialog.innerHTML='<button class="dismissChoice" aria-label="Закрыть настройки"><svg aria-hidden="true" viewBox="0 0 44 44" fill="none" stroke-linecap="round"><circle cx="22" cy="22" r="20" stroke="#efcf90" stroke-dasharray="31 31.832" stroke-width="1.25"/><path d="M15.5 15.5L28.5 28.5"/><path d="M28.5 15.5L15.5 28.5"/></svg></button>'+deco+'<h2 id="choiceTitle">Настройки аналитики</h2><p class="seaStatus"></p><p>Сайт работает и без Метрики. Выбор можно изменить внизу любой страницы. '+link+'</p><p>В предпросмотре счётчик отключён. Ваш выбор хранится только в этом браузере до 180 дней.</p>'+buttons
 document.body.append(banner,dialog)
 function render(){
 banner.hidden=!!value||dialog.open
 dialog.querySelector('.seaStatus').textContent=value==='yes'?'Вы разрешили аналитику.':value==='no'?'Вы отклонили аналитику.':'Вы ещё не сделали выбор.'
 }
 window.openSeaPreferences=()=>{dialog.showModal();render()}
 document.querySelectorAll('[data-privacy-settings]').forEach(b=>b.onclick=window.openSeaPreferences)
 dialog.querySelector('.dismissChoice').onclick=()=>dialog.close()
 dialog.onclose=render
 for(const root of [banner,dialog])root.addEventListener('click',e=>{
 const pick=e.target.dataset.pick
 if(!pick)return
 value=pick
 try{localStorage.setItem(key,JSON.stringify({value,until:Date.now()+180*86400000}))}catch{}
 if(dialog.open)dialog.close()
 render()
 })
 addEventListener('storage',e=>{if(!e.key||e.key===key){value=read();render()}})
 addEventListener('pageshow',()=>{value=read();render()})
 render()
})()


// Pointer activation and Escape restore focus without painting a keyboard ring.
document.addEventListener('pointerdown',()=>document.documentElement.removeAttribute('data-key-nav'),true)
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'||e.key==='Tab'||e.key.startsWith('Arrow'))
  document.documentElement.toggleAttribute('data-key-nav',e.key!=='Escape')
},true)

