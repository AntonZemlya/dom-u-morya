(()=>{
'use strict'
const data=JSON.parse(document.getElementById('site-data').textContent)
const CATALOG_VERSION=data.catalog_version??(location.hostname==='zhk-dom-umorya.ru'?'bundled':null)
const flats=data.apartments.filter(f=>f.developer_availability==='InStock').sort((a,b)=>a.price_rub-b.price_rub)
const asOf=document.getElementById('catalog-checked-at')?.textContent||data.snapshot_date

const albums=Object.fromEntries(data.media.construction.map(m=>[m.title,m.images.map(p=>[p.src,p.title])]))
const emit=name=>document.dispatchEvent(new Event('dom:'+name))
let statusRequest
const settings=()=>statusRequest??=fetch('api/form-status.php',{cache:'no-store',signal:AbortSignal.timeout(4000)})
 .then(r=>r.ok?r.json():null).catch(()=>null)
let pending=false, previous
const places = [
 ['Набережная','≈ 5','пешком','От проспекта Адмирала Лунина можно спуститься к морю. Пять минут — ориентир до набережной. До оборудованной части пляжа нужно пройти дальше.'],
 ['Городской сад','5','на машине','За тенистыми аллеями можно отправиться в Городской сад. Из Приморского района туда удобно заехать по дороге в центр.'],
 ['Приморский парк','10','на машине','Если хочется сменить набережную на прогулку среди деревьев, рядом с побережьем есть ещё один маршрут. На поездку туда и обратно заложите около двадцати минут.'],
 ['Железнодорожный вокзал','20','на машине','Двадцать минут — ориентир для самой поездки. Если встречаете близких, оставьте время на парковку и дорогу до платформы.']
]
const tour=[
 ['Своё дело на первой линии','Представьте кофейню с окнами на прогулочную улицу. Или цветочную лавку, за букетом в которую спускаются прямо из дома. На первом этаже предусмотрено 15 коммерческих помещений.'],
 ['Берег за порогом','В лобби продолжается палитра побережья. Светлое дерево, оттенки тёплого песка, мягкий рассеянный свет. Даже когда за окнами ноябрь, здесь остаётся немного лета.'],
 ['Выше, к горизонту','У этого дома есть два разных утра. Внизу можно выйти к морю, пока на берегу ещё тихо. А наверху, в квартире с видом на море, встретить рассвет на своём балконе. В доме предусмотрено три лифта.'],
 ['Ориентир на берегу','Когда возвращаешься с долгой прогулки вдоль моря, свой дом видно издалека. На фоне неба выделяются светлый фасад и линии открытых балконов.'],
 ['Вечер на своей террасе','Ужин на двоих, огни города и море до самого горизонта. В некоторых квартирах на верхних этажах есть открытые террасы. Летом здесь можно устроить вторую гостиную.'],
 ['Дом начинается во дворе','С дорожки среди цветов вы попадаете прямо в лобби. Вход на уровне земли особенно ценишь, когда с пляжа возвращается вся семья с коляской и детскими самокатами.'],
 ['На велосипеде вдоль моря','Выехать к воде до завтрака или прокатиться всей семьёй на закате? В доме предусмотрели место для велосипедов и колясок, чтобы любимый маршрут начинался прямо у двери.'],
 ['Место встречи','В доме у моря всегда найдётся повод позвать близких в гости. Встретить их внизу, оставить чемоданы у себя и сразу повести на берег — показать свой любимый закат.']
]
const artwork={
  "tower": "assets/cinema/tower.webp",
  "court": "assets/cinema/court.webp",
  "elevators": "assets/cinema/elevators.webp",
  "shops": "assets/cinema/shops.webp",
  "living": "assets/cinema/living.webp",
  "terrace": "assets/cinema/terrace.webp",
  "bikes": "assets/cinema/bikes.webp",
  "bath": "assets/cinema/bath.webp",
  "entrance": "assets/cinema/entrance.webp",
  "kitchen": "assets/cinema/kitchen.webp",
  "lobby": "assets/cinema/lobby.webp",
  "hall": "assets/cinema/hall.webp"
}
const cinemaShots=['shops','lobby','elevators','tower','terrace','court','bikes','entrance']
const gallery=cinemaShots.map((key,i)=>[artwork[key],...tour[i]])
// Start on the terrace, then follow the path home from the promenade.
gallery.splice(0,8,...[4,3,1,2,0,5,6,7].map(i=>gallery[i]))
const diary = [
['Каркас третьего этажа','26 ноября застройщик сообщил о начале работ на третьем этаже. Уже видно, как меняется силуэт дома со стороны улицы.',[
['Угол дома','На углу видны бетонные колонны сразу нескольких уровней. Между ними ещё нет стен, поэтому хорошо читается глубина будущих помещений.'],
['Под будущей плитой','Ряд временных стоек поддерживает форму для заливки. Внизу видны широкие проёмы первого этажа.'],
['Дом со стороны улицы','На общем плане можно проследить, как перекрытия соединяют отдельные колонны. Вместе они образуют каркас дома.'],
['Между деревьями','С противоположной стороны ограды уже видно верхнюю площадку. Зелёный забор помогает сравнить высоту дома с октябрьскими снимками.'],
['Следующее перекрытие','По краям верхнего уровня выступают жёлтые балки. На них собирают основание для следующей бетонной плиты.']]],
['Первый наземный этаж','В октябре работы вышли из котлована. Застройщик сообщил о начале устройства железобетонных конструкций первого этажа.',[
['Границы помещений','Из перекрытия цоколя поднимаются колонны. Между ними уже можно представить ширину помещений на первом этаже.'],
['На стыке двух уровней','Тёмная часть стены внизу отмечает цоколь. Выше на временных опорах собирают настил следующего перекрытия.'],
['Со стороны въезда','Если смотреть через площадку, за навесом хорошо виден ряд новых колонн. Над ними оставили стальные стержни для продолжения каркаса.'],
['Вид из квартала','С этой точки дом впервые хорошо видно над оградой. Через месяц с того же места можно будет сравнить уже несколько этажей.'],
['Под настилом','Частые стойки держат настил по всей длине будущего пролёта. После того как бетон наберёт прочность, временные опоры уберут.'],
['Вдоль фасада','На переднем плане сложены синие стойки. Такие же элементы уже поддерживают перекрытие вдоль длинной стороны дома.']]],
['Из цоколя к первому этажу','С высоты видно, как устроена нижняя часть дома. Внутри общего контура появились стены и опоры.',[
['Контур цоколя','По краю видна тёмная защитная поверхность стен. Внутри ещё открыт весь нижний уровень дома.'],
['Внутри периметра','Ряды бетонных опор делят широкую площадку на пролёты. Сверху хорошо видно, как они расположены относительно наружной стены.'],
['Со стороны торца','С этого ракурса можно заглянуть вдоль центральной части дома. По обе стороны остаются открытые участки будущего перекрытия.'],
['С высоты','По длинной стороне видны щиты и готовые участки стен. Короткая сторона обращена к дороге за оградой.']]],
['Перекрытие над цоколем','В августе над стенами начали собирать настил. Месяц назад на этом месте были открытые арматурные каркасы.',[
['Стальная сетка','Почти всю верхнюю площадку закрывает сетка арматуры. Вертикальные стержни отмечают места будущих стен и опор.'],
['Край настила','Вдоль ближайшей стены видны край настила и временные опоры. Сверху готовят площадку под бетон.'],
['Угловая часть','С угла хорошо видно, как длинная и короткая стены замыкают контур. На верхнем уровне остаются прямоугольные проёмы.'],
['Вдоль наружной стены','За светлой стеной цоколя проступают линии внутренних конструкций. Рядом оставлен проход для техники.'],
['Под перекрытием','Со стороны торца можно увидеть, что находится под настилом. Между бетонными опорами ещё открыты широкие пролёты.']]],
['Стены цокольного этажа','К концу июля застройщик подтвердил заливку фундаментной плиты. На ней уже собирают и бетонируют стены и опоры цоколя.',[
['За оградой','Пока дом почти не виден с улицы. Основная работа идёт ниже уровня дороги, на дне котлована.'],
['Спуск на площадку','С временной лестницы хорошо видно, как густо расположены стальные стержни. Вокруг них соберут форму для бетона.'],
['Перед заливкой','Щиты на переднем плане собраны в стопки. Из них делают опалубку, которая удерживает бетон, пока он твердеет.'],
['Первый угол','У края плиты уже появилась невысокая бетонная стена. Из неё выступает арматура для продолжения конструкции.'],
['Будущие опоры','Вертикальные стальные каркасы стоят прямо на плите. После заливки на их месте появятся железобетонные опоры.'],
['Масштаб площадки','За деревьями видны верхушки арматуры. Соседний дом даёт представление о расстоянии от стройки до жилого квартала.']]],
['Основание дома','В июне рабочая площадка в котловане покрывается рядами арматуры. Так готовят основание фундаментной плиты.',[
['Вид от ограды','Границы дома можно проследить по тёмному прямоугольнику на дне котлована. Вдоль него оставили место для прохода.'],
['На уровне арматуры','Со ступеней видно пересечение стержней. Такая сетка внутри бетона помогает плите воспринимать нагрузку.'],
['Край будущей плиты','Отсюда хорошо видна разница между светлым основанием и участком, на котором уже уложена арматура.'],
['Подъезд к котловану','На ближней стороне оставили место для подачи материалов. За ограждением продолжается подготовка основания.'],
['Вся площадка','Длинная сторона будущего дома видна почти целиком. Работы сосредоточены у основания, пока над землёй ещё нет этажей.']]],
['Подготовка к фундаменту','После земляных работ на дне котлована появилась ровная светлая площадка. На следующих снимках здесь уже будет арматура.',[
['Первые ровные участки','Сверху видно, как на дне котлована формируется ровное основание. По краям ещё работают с грунтом.'],
['От края до края','Светлая поверхность заняла большую часть площадки. Вдоль стенок котлована остаются узкие рабочие проходы.'],
['Вид вдоль дома','По прямоугольному основанию можно оценить длину будущего корпуса. Рядом складируют материалы для следующего этапа.'],
['Со стороны въезда','С этой точки видна и рабочая площадка, и подъезд техники. На краю котлована оставили свободное пространство для разгрузки.']]],
['Котлован','Так выглядел участок в начале фотоотчётов. По мере выемки грунта становятся видны габариты будущего дома.',[
['На месте будущего дома','Между дорогой и деревьями очерчен периметр стройки. Внутри ограды техника выбирает грунт.'],
['Длинная сторона','С высоты уже можно различить прямоугольник котлована. Вдоль одной из его сторон расположены временные постройки.'],
['Работа в глубине','Центр площадки заметно ниже проезжей части. Техника работает на нескольких участках дна котлована.'],
['Вдоль ограждения','С этой стороны особенно хорошо виден перепад высот между дорогой и основанием будущего дома.'],
['Подъезд для техники','Широкий спуск соединяет уровень улицы с котлованом. По нему вывозят грунт и доставляют материалы.']]]
]
Object.values(albums).forEach((pics,m)=>pics.forEach((pic,i)=>pic.splice(1,1,...diary[m][2][i])))

/* Drag and playback share the same two photographs and the same continuous pose. */
function createSceneDeck({stage, media, count, render, change, reduced, initial = 0, transitionFor, swipeOnButtons=false, layout, settle}) {
  const panes = new Map();
  const wrap = index => (index + count) % count;
  // Leave enough of the reveal for playback after a quick swipe.
  const gain = 1.06;
  let reflection=null;
  let current = initial;    // Selected by the visitor.
  let resting = initial;    // Last fully visible pane.
  let pair = null;
  let flight = null;
  let gesture = null;
  let wheel = null;
  let wheelTimer = 0;
  let wheelSettling = false;
  let suppressClickUntil = 0;

  function pane(index) {
    if (!panes.has(index)) {
      const el = render(index);
      el.classList.add('scene-pane');
      if (el.parentElement !== media) media.append(el);
      panes.set(index, el);
    }
    return panes.get(index);
  }

  function paint(p) {
    pair.p=p;
    const {from,to,dir,transition}=pair;
    const [outgoing,incoming]=transition.frames(p,dir);
    Object.assign(pane(from).style,outgoing);
    Object.assign(pane(to).style,incoming);
    layout?.(from,to,p);
    if(transition.glint){
      if(!reflection){
        reflection=document.createElement('div');
        reflection.className='reflection';
        reflection.setAttribute('aria-hidden','true');
        media.append(reflection);
      }
      reflection.style.transform='translateX('+(dir*(p-.5)*134)+'%) skewX('+(-dir*11)+'deg)';
      reflection.style.opacity=.56*Math.sin(Math.PI*p);
    }
  }

  function stopFlight() {
    if (!flight) return;
    cancelAnimationFrame(flight.id);
    flight=null;
  }

  function display(from,to,dir) {
    if (pair && pair.from===from && pair.to===to && pair.dir===dir) return;
    pane(from);
    if (to!==null) pane(to);
    for (const [index,el] of panes) {
      el.hidden=index!==from && index!==to;
      el.classList.toggle('active',!el.hidden);
      el.style.zIndex=index===from ? '1' : '';
      el.inert=index!==current;
      if (transitionFor) {
        el.style.opacity=''; el.style.maskPosition=''; el.style.maskImage=''; el.style.maskSize='';
      }
      el.style.clipPath='';
      el.style.transform='';
    }
    stage.classList.toggle('scene-moving',to!==null);
    if(reflection)reflection.style.opacity=0;
    if (to===null) {
      pair=null;
      resting=from;
      settle?.(from);
    } else {
      pair={from,to,dir,p:0,transition:transitionFor()};
      paint(0);
    }
  }

  function select(index) {
    if (current===index) return;
    current=index;
    for (const [i,el] of panes) el.inert=i!==current;
    change(index);
  }

  function animateSelection(rollback=false) {
    if (reduced.matches) {stopFlight();display(current,null);return;}
    if (!pair) {
      if (current===resting) return;
      const forward=wrap(current-resting);
      display(resting,current,forward<=count/2 ? 1 : -1);
    }
    // A third requested scene can follow either end of the current reveal.
    // Finish the shorter leg without replacing a partly exposed photograph.
    const end=current===pair.to ? 1 : current===pair.from ? 0 : (flight?.end ?? (pair.p>=.5 ? 1 : 0));
    if (flight && flight.end===end) return;
    stopFlight();
    const start=pair.p;
    const endpoint=end ? pair.to : pair.from;
    const span=Math.abs(end-start);
    const finish=()=>{
      flight=null;
      display(endpoint,null);
      if (current!==endpoint) animateSelection();
    };
    if (span<.0001 || typeof requestAnimationFrame!=='function') {finish();return;}
    // Light, framing and both exposures use the same progress, even after
    // direction reversal. Interruptions retain the last actually painted pose.
    const ms=pair.transition.duration;
    const duration=rollback ? 170+250*Math.sqrt(span) : Math.max(130,ms*Math.pow(span,.62));
    const ticket={end,id:0};
    flight=ticket;
    const began=performance.now();
    function step(now){
      if(flight!==ticket)return;
      const t=Math.max(0,Math.min(1,(now-began)/duration));
      if(t>=1){finish();return;}
      const progress=rollback?1-(1-t)**3:curve(t);
      paint(start+(end-start)*progress);
      ticket.id=requestAnimationFrame(step);
    }
    ticket.id=requestAnimationFrame(step);
  }

  // cubic-bezier(.37,.08,.30,1), as in the original button transition
  function curve(t){
    const cubic=(x,a,b)=>3*(1-x)*(1-x)*x*a+3*(1-x)*x*x*b+x*x*x;
    let lo=0,hi=1;
    for(let i=0;i<13;i++){
      const m=(lo+hi)/2;
      if(cubic(m,.37,.30)<t)lo=m;else hi=m;
    }
    return cubic((lo+hi)/2,.08,1);
  }

  function beginDrag() {
    stopFlight();
    if (!pair) return {base:resting,offset:0};
    if (current!==pair.from && current!==pair.to) select(pair.p<.5 ? pair.from : pair.to);
    const from=current===pair.from;
    return {base:current,offset:pair.dir*(from ? pair.p : pair.p-1),original:pair,side:from ? pair.dir : -pair.dir};
  }

  function neighbour(drag,dir) {
    if (dir===drag.side) return drag.original.from===drag.base ? drag.original.to : drag.original.from;
    return wrap(drag.base+dir);
  }

  function follow(drag,dx) {
    if (reduced.matches) return;
    const offset=drag.offset-dx/Math.max(1,media.offsetWidth)*gain;
    const dir=Math.sign(offset);
    if (!dir) {display(drag.base,null);return;}
    const p=Math.min(1,Math.abs(offset));
    if (dir===drag.side) {
      const old=drag.original;
      display(old.from,old.to,old.dir);
      paint(old.from===drag.base ? p : 1-p);
    } else {
      display(drag.base,neighbour(drag,dir),dir);
      paint(p);
    }
  }

  function clearWheel() {
    clearTimeout(wheelTimer);wheel=null;wheelSettling=false;
  }
  function go(index) {
    clearWheel();
    if (gesture && stage.hasPointerCapture(gesture.id)) stage.releasePointerCapture(gesture.id);
    gesture=null;
    stage.classList.remove("dragging");
    select(wrap(index));
    animateSelection();
  }

  // Once direction is clear, releasing slowly or holding still should not undo it.
  const commitDistance = () => Math.max(14,Math.min(23,media.offsetWidth*.036));
  function latch(g,dx) {
    if(Math.abs(dx)>=commitDistance()) g.intent=Math.sign(dx);
    else if(Math.abs(dx)<=7 || Math.sign(dx)!==g.intent) g.intent=0;
  }
  stage.addEventListener('pointerdown',event=>{
    if (event.isPrimary && event.button===0) suppressClickUntil=0;
    if (event.pointerType==='touch'&&!event.isPrimary&&gesture) {
      end({pointerId:gesture.id,timeStamp:event.timeStamp},true);
      return;
    }
    if (event.button!==0 || !event.isPrimary || event.target.closest('a,select,input,textarea,.quick') || (!swipeOnButtons && event.target.closest('button:not(.peek)'))) return;
    if (wheel) animateSelection(true);
    clearWheel();suppressClickUntil=0;
    gesture={id:event.pointerId,x:event.clientX,y:event.clientY,dx:0,drag:null,intent:0};
  });
  stage.addEventListener('pointermove',event=>{
    if (!gesture || gesture.id!==event.pointerId) return;
    if (event.pointerType==='mouse' && event.buttons===0) {end(event,false,gesture.dx);return;}
    const dx=event.clientX-gesture.x,dy=event.clientY-gesture.y;
    if (!gesture.drag) {
      if (Math.abs(dy)>=9 && Math.abs(dy)>Math.abs(dx)*1.2) {gesture=null;return;}
      if (Math.abs(dx)<8 || Math.abs(dx)<1.25*Math.abs(dy)) return;
      gesture.drag=beginDrag();
      stage.setPointerCapture(event.pointerId);
    }
    stage.classList.add("dragging");
    gesture.dx=dx;
    latch(gesture,dx);
    follow(gesture.drag,dx);
    event.preventDefault();
  });
  function end(event,cancelled,lastDistance) {
    if (!gesture || gesture.id!==event.pointerId) return;
    const g=gesture;gesture=null;
    stage.classList.remove("dragging");
    if (!g.drag) {
      // A short flick may be coalesced into down/up with no intermediate move.
      const x=event.clientX-g.x, y=event.clientY-g.y;
      if(cancelled || Math.abs(x)<commitDistance() || !(Math.abs(x)>1.25*Math.abs(y)))return;
      g.drag=beginDrag();
    }
    if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId);
    suppressClickUntil=performance.now()+350;

    // A capture-loss event can have no position, and a mousemove without
    // buttons may arrive after release. Only trust the held part of the drag.
    const dx=lastDistance ?? (cancelled ? g.dx : event.clientX-g.x);
    if (dx!==g.dx) follow(g.drag,dx);
    latch(g,dx);
    const complete=!cancelled && !!g.intent;
    let target=g.drag.base;
    if (complete) target=neighbour(g.drag,-g.intent);
    select(target);
    animateSelection(!complete);
  }
  stage.addEventListener('pointerup',event=>end(event,false));
  stage.addEventListener('pointercancel',event=>end(event,true));
  stage.addEventListener('lostpointercapture',event=>{
    // The touch target's lost capture bubbles when the stage takes ownership.
    if (event.target===stage && gesture && gesture.drag) end(event,event.pointerType!=='mouse' || event.buttons!==0,gesture.dx);
  });
  stage.addEventListener('click',event=>{
    if (event.detail!==0 && performance.now()<suppressClickUntil) {
      event.preventDefault();event.stopImmediatePropagation();
    }
  },true);
  stage.addEventListener('wheel',event=>{
    if (event.target.closest('.quick,select,input') || gesture || event.ctrlKey || event.metaKey || event.shiftKey || Math.abs(event.deltaX)<1 || Math.abs(event.deltaX)<=Math.abs(event.deltaY)*1.45) return;
    event.preventDefault();
    clearTimeout(wheelTimer);
    if (!wheelSettling) {
      if (!wheel) wheel={drag:beginDrag(),dx:0};
      const unit=event.deltaMode===1 ? 16 : event.deltaMode===2 ? media.offsetWidth : 1;
      wheel.dx-=event.deltaX*unit;
      follow(wheel.drag,wheel.dx);
      if (Math.abs(wheel.dx)>=Math.max(32,commitDistance())) {
        select(neighbour(wheel.drag,wheel.dx<0 ? 1 : -1));
        animateSelection();wheel=null;wheelSettling=true;
      }
    }
    wheelTimer=setTimeout(()=>{
      if (wheel) animateSelection(true);
      clearWheel();
    },160);
  },{passive:false});
  stage.addEventListener('dragstart',event=>event.preventDefault());
  stage.addEventListener('keydown',event=>{
    if(event.target.closest('input,select,textarea'))return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !['ArrowLeft','ArrowRight'].includes(event.key)) return;
    event.preventDefault();go(current+(event.key==='ArrowRight' ? 1 : -1));
  });
  stage.tabIndex=0;
  change(current);
  display(current,null);
  return {go, destroy(){clearWheel();stopFlight();}};
}

const tideLabel='<svg aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><g><path d="M8 16a8 8 0 1 1 16 0M16 1v2M4 6l2 2M28 6l-2 2"/></g><path d="M2 19q3.5-3 7 0t7 0 7 0 7 0M5 24q3-2.7 6 0t6 0 6 0 5 0M11 28q3-2 6 0t5 0"/></svg><span>Оставить заявку</span>'
const $=q=>document.querySelector(q), $$=q=>Array.from(document.querySelectorAll(q)), dlg=$('dialog:has(article)'), body=document.body
const num=n=>String(n).padStart(2,'0'),money=n=>Math.round(n).toLocaleString('ru-RU')+' ₽',area=f=>String(f.area_m2).replace('.',',')+' м²'
const home='assets/hero-desktop.webp', arch='assets/architecture.webp',coast='assets/location.webp', sunset='assets/cta.webp'
const labels=['Студия','1 спальня','2 спальни','3 спальни']
const rooms=[['Гостиная','living','Останется выбрать диван и повесить шторы. Обои, ламинат, натяжной потолок, розетки и выключатели предусмотрены в проекте отделки.'],['Кухня','kitchen','На полу ламинат, на стенах обои. Для бытовой техники подготовят выводы.'],['Прихожая','hall','Металлическая входная дверь, межкомнатные двери и готовые покрытия пола и стен.'],['Санузел','bath','На полу плитка, на стенах плитка и краска. Потолок натяжной. В квартире предусмотрен бойлер.']].map(([n,k,d])=>[artwork[k],n,d])
const points=places
const scenes=[[home,'Первая линия','top'],[arch,'Архитектура','about'],[coast,'У моря','place'],[rooms[0][0],'Интерьеры','finish'],[sunset,'Закат','contacts']]
let seaOnly=false, exactFloor=0,scene=0,room=0,point=0,g=0,month=0,shot=0,filter=-1,budget=20,floorMin=2,sorted='price_rub',size=6,selected=flats[0],rate=6,years=20,down=30,light=[],li=0
const months=Object.keys(albums)
const altFor=(src,fallback)=>data.imageAlt[src.replace(/-640\.webp$/, '-1000.webp')]||fallback
const planDescription=f=>ContentModel.planAlt(f,f.plans[planIndex(f)].type)
const photo=(src,alt='',cls='')=>`<img class="${cls}" ${src.endsWith('.preview.webp')?'width="400" height="300"':''} src="${ContentModel.esc(src)}" loading="lazy" alt="${ContentModel.esc(alt?altFor(src,alt):'')}">`
const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches
const icon=(key)=>`<i class="ic ic-${key}" aria-hidden="true"></i>`
const control=(key,label,action,n=0,cls='')=>`<button class="tool ${cls}" aria-label="${label}" title="${label}" data-do="${action}" data-id="${n}">${icon(key)}</button>`
const controls=(k,i,n)=>`<div class="controls">${control('prev','Назад',k,-1)}<span aria-live="polite">${num(i+1)} / ${num(n)}</span>${control('next','Далее',k,1)}</div>`
const btn=(a,t,c='',val='')=>`<button type="button" data-do="${a}" data-id="${val}" class="${c}">${t}</button>`
let effect=0, serial=0, face=0, intent=false,detailsOpen=false, favoritesOnly=false
const likes=new Set()
function menu(){
 const active=$$('section').filter(el=>el.getBoundingClientRect().top<=innerHeight*.39).pop()?.id
 const feature=arch
 const item=(key)=>key==='remote'?btn('remoteInfo','Покупка онлайн'):jump(key,groups[key],key===active?'current':'')
 show(`<div class="navphoto">${photo(feature,'')}<div>${jump('top',seaBrand,'brand')}<p>Мариуполь<br>пр. Адмирала Лунина, 25</p></div></div>
 <div class="directory">
 <div class="navtitle">${jump('top',seaBrand,'brand')}<span class="navCity">Мариуполь</span></div>
 <div class="navmain">${order().filter(k=>['about','plans','pricing','gallery','place','finish'].includes(k)).map(item).join('')}</div>
 <div class="navmore">${['rental','progress','remote','developer','faq','contacts'].map(item).join('')}</div>
 <div class="navfoot">${callLink}${btn('lead',tideLabel,'pill navbook tide')}</div></div>`,'navdlg')
}
function galleryPane(i){
 const el=panel(photo(gallery[i][0],gallery[i][1]),[2,3,7].includes(i)?'portrait':'landscape')
 if(el.classList.contains('portrait'))el.style.setProperty('--tone','url("'+new URL(gallery[i][0],document.baseURI).href+'")')
 return el
}
function progress(){let m=months[month],pics=albums[m],one=pics[shot];return `${tag('Фотоотчёт · '+m)}<div class="heading"><h2>Ход строительства</h2>${controls('month',month,months.length)}</div><div class="timeline">${months.map((t,i)=>btn('time',t.split(' ')[0],month===i?'on':'',i)).join('')}</div>
<div class="milestone"><h3>${diary[month][0]}</h3><p>${diary[month][1]}</p></div><div class="report" data-swipe="shot"><div class="viewer">${photo(one[0],one[1])}${control('zoom','Открыть фото строительства','build',0,'enlarge')}</div><div><div class="storytext" aria-live="polite"><h3>${one[1]}</h3><p>${one[2]}</p></div><div class="thumbnails">${pics.map(([src,t],i)=>btn('thumb',photo(src.replace('-1000','-640'),t),shot===i?'active':'',i)).join('')}</div>${controls('shot',shot,pics.length)}</div></div>`}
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
 const coverStage=$('#top')
 coverDeck=mountDeck('cover',coverStage,$('.heroTrack'),scenes,scene,i=>(i===0&&$('.heroTrack .original'))||panel(
  '<picture>'+(i?'':'<source media="(max-width:540px)" srcset="assets/hero-mobile.webp"><source media="(max-width:1000px)" srcset="assets/hero-tablet.webp">')+
  '<img class="back" '+(i?'':'fetchpriority="high"')+' src="'+scenes[i][0]+'" alt="'+ContentModel.esc(altFor(scenes[i][0],scenes[i][1]))+'"></picture>',i?'':'original'),i=>{
   scene=i
   if($('#reel')){
    const next=$('#reel .nextpic'),j=(i+1)%scenes.length
    next.querySelector('img').src=scenes[j][0]
    next.querySelector('span').innerHTML='Далее · '+num(j+1)+' / 05<br><b>'+scenes[j][1]+'</b>'
   }
   if($('.miniReel span'))$('.miniReel span').textContent=num(i+1)+' / 05'
  })
 const finishStage=$('#finish');finishStage.setAttribute('aria-label','Чистовая отделка')
 roomDeck=mountDeck('room',finishStage,$('.roomTrack'),rooms,room,i=>{const el=panel(photo(rooms[i][0],rooms[i][1]));el.style.setProperty('--room-bg','url('+new URL(rooms[i][0],document.baseURI).href+')');return el},i=>{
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
 lightDeck=mountDeck(items===gallery?'tour':items===rooms?'room':'light',stage,stage,items,i,j=>panel(photo(items[j][0],items[j][3]||items[j][1])),j=>{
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
 return `<div class="lot blueprint" data-lot-id="${f.id}">${taste(f)}
 ${btn('flat',`<span class="lotname">${labels[f.bedrooms]} · № ${f.number}</span><b>${area(f)}</b><span class="storey">${f.floor} этаж из ${f.floors_total}</span>
 <span class="planPrint"><span class="bounds">${photo(cleanPlan(f),planDescription(f))}<i></i><i></i><i></i><i></i></span></span>
 <span class="perks">${perks(f)}</span>
 <span class="amount"><strong>${money(f.price_rub)}</strong><span>${money(f.price_per_m2_rub)}/м²</span></span>`,'lotbutton',f.number)}
 ${actions(f)}</div>`
}
function plans(){
 if(!flats.length)return '<h2>Квартиры и цены</h2><p>Наличие и цены уточняются.</p>'+btn('lead','Уточнить наличие','pill')
 const n=[budget!=20,seaOnly,exactFloor>0,sorted!=='price_rub'].filter(Boolean).length
 return `${tag(ContentModel.esc(asOf))}<div class="heading"><h2>Квартиры и цены</h2><span>Квартир · ${flats.length} · Планировок · ${new Set(flats.map(f=>f.plan_group_id)).size}${selected?" · от "+money(flats[0].price_rub):""}</span></div>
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
function comparable(){
 return [[87,7,2.78],[210,15,3.23]].every(([n,floor,height])=>{
   const f=flat(n)
   return f?.floor===floor&&f.bedrooms===1&&Number(f.ceiling_height_detail_m)===height&&f.detail_verified
 })
}
function compareHomes(){
 if(!comparable())return
 const pair=[flat(87),flat(210)]
 const diff=Math.abs(pair[0].area_m2-pair[1].area_m2).toFixed(1).replace('.',',')
 show(`${tag("Две квартиры с одной спальней")}<h3>7-й и 15-й этажи</h3><p>У этих двух квартир площадь отличается всего на ${diff}&nbsp;м². На 15-м этаже потолок на 45&nbsp;см выше.</p>
 <div class="pair">${pair.map((f,i)=>`<div class="pairHome">${taste(f)}<button class="pairPlan" data-do="flat" data-id="${f.number}"><strong>${f.floor}-й этаж</strong><span>№ ${f.number} · ${area(f)}</span><div class="pairHeight">Потолок <b>${i?'3,23':'2,78'} м</b></div>${photo(cleanPlan(f),planDescription(f))}<b>${money(f.price_rub)}</b></button>${actions(f)}</div>`).join('')}</div>`,'floorPair')
 dlg.setAttribute('aria-label','Сравнить 7-й и 15-й этажи')
}
function openFlat(f,p=planIndex(f)){
 face=p;selected=f;dlg.dataset.plan=f.number
 show(`<div class="drawing"><div class="viewer">${photo(f.plans[p].local_path,ContentModel.planAlt(f,f.plans[p].type))}${control('zoom','Увеличить план','largePlan',0,'enlarge')}</div><div>${f.plans.map(({type},i)=>btn('drawing',({furnished:'С мебелью',unfurnished:'Без мебели',floor:'На этаже'})[type],p===i?'on':'',i)).join('')}</div></div>
 <div class="lotdesc">${tag('Дом у моря · Квартира № '+f.number)}${taste(f)}<h3>${labels[f.bedrooms]}<br>${area(f)}</h3><div class="metrics">${[['Этаж',f.floor+' из '+f.floors_total],['Секция',f.section],['Сдача',ContentModel.esc(f.completion_display)],['Отделка',ContentModel.esc(f.finishing)],['Цена за м²',money(f.price_per_m2_rub)]].map(([a,b])=>`<div><span>${a}</span><b>${b}</b></div>`).join('')}</div>
 <p>${f.features.filter(x=>x!=='Чистовая отделка').map(ContentModel.esc).join(' · ')}</p><h4>${money(f.price_rub)}</h4><small>${ContentModel.esc(asOf)}</small>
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
 if(!selected)return '<h2>Способы покупки</h2>'+btn('lead','Уточнить условия','pill')
 const f=selected, x=financial()
 return `${tag('Способы покупки')}<h2>Три способа стать владельцем</h2><div class="ways">${methods.map(([t,b,d],i)=>`<button data-do="program" data-id="${i}" aria-pressed="${method===i}"><strong>${b}</strong><b>${t}</b><span>${d}</span></button>`).join('')}</div>
 <div class="funds"><div><div class="chosen">${photo(cleanPlan(f),planDescription(f))}<div>${tag('Квартира № '+f.number+' · '+f.floor+' этаж · '+area(f))}<h3>${money(f.price_rub)}</h3>${btn('choose','Сменить планировку','line')}</div></div>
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
 if(CATALOG_VERSION){
   const response=await fetch('/',{method:'HEAD',cache:'no-store',signal:AbortSignal.timeout(5000)})
   if(!response.ok||response.headers.get('X-Dom-Catalog-Snapshot')!==CATALOG_VERSION||response.headers.get('X-Dom-Catalog-Status')!=='confirmed'){
     b.textContent='Обновите страницу для проверки цены';return
   }
 }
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
 write(asOf+'. Пример для сравнения, без страховки.',1450,26);write('Условия уточняйте в банке. Не является публичной офертой.',1500,26);write('Агентство «Яра»     +7 (952) 956-88-75     info@anyara.ru',1620)
 const pdf=new window.jspdf.jsPDF({unit:'mm',format:'a4'});pdf.addImage(c.toDataURL('image/jpeg',.94),'JPEG',0,0,210,297);pdf.save('Dom-u-morya-'+f.number+'.pdf')
 }catch(err){console.error('PDF export',err.message);b.textContent='Повторить загрузку';b.disabled=false;return}
 emit('pdf-download');b.textContent='Скачать PDF';b.disabled=false
}

const jump=(id,t,c='')=>`<a href="#${id}" class="${c}">${t}</a>`
const tag=t=>`<div class="tag">${t}</div>`

const groups={rental:'Квартира для аренды',about:'О доме',finish:'Отделка',place:'Расположение',gallery:'Галерея',plans:'Квартиры',pricing:'Покупка',developer:'Застройщик и документы',progress:'Строительство',faq:'Вопросы',contacts:'Контакты'}
const order=()=>['about','gallery','finish','place','plans','pricing','rental','progress','developer','faq','contacts']
const seaBrand=`<svg class="seaMark" viewBox="0 0 64 52" fill="none" aria-hidden="true">
 <g stroke="currentColor" stroke-width="1.55" stroke-linejoin="round" stroke-linecap="round">
 <path d="M14 37a22 22 0 1 1 36-2" stroke="#f3d9aa"/>
 <path d="M22 36V20l11-9 5 5v21M26 36V17m4 20V14m3-3v27m5-12 5 4v9"/>
 </g>
 <path fill="currentColor" d="M0 44Q14 32 34 40T64 40Q53 51 32 44T0 44ZM4 47Q14 39 31 46T56 47Q47 55 30 49T4 47Z"/>
</svg><span class="seaName"><span class="seaTitle">Дом у моря</span><i aria-hidden="true"></i><small>Жилой комплекс</small></span>`
const receiver='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M7.6 3.2c-.9-1.6-4.9.4-4.9 2.8 0 6.4 8.6 15.1 15.2 15.1 2.4 0 4.3-3.9 2.8-4.9l-3.6-2a1.6 1.6 0 0 0-2 .3l-1.5 1.6a16.2 16.2 0 0 1-5.8-5.8l1.5-1.6a1.65 1.65 0 0 0 .3-2z"/><path d="M14 3a8 8 0 0 1 7 7M14 7a4 4 0 0 1 3 3"/></svg>'
const callLink=`<a class="phone" aria-label="Позвонить +7 (952) 956-88-75" href="tel:+79529568875">${receiver}<span>+7 (952) 956-88-75</span></a>`
function locationPart(){let [name,n,how,d]=points[point];return `<div class="shore">${photo(coast,'Прогулка вдоль берега','back')}<div class="wash"></div><div>${tag('Приморский район')}<h2>Вдоль моря</h2><p class="shoreAddress">Мариуполь, пр. Адмирала Лунина, 25</p><a class="photoAction" href="https://yandex.ru/maps/?rtext=47.067329%2C37.50867~${encodeURIComponent('Мариуполь, '+name)}&rtt=${point?'auto':'pd'}" target="_blank" rel="noopener"><svg viewBox="0 0 24 24"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.8"/></svg>Маршрут в Яндекс Картах</a></div></div><div class="near"><div class="dest">${points.map(([t,m,w],i)=>btn('dest',`<span>${t}</span><b>${m} мин ${w}</b>`,point==i?'on':'',i)).join('')}</div><div id="journey" data-swipe="journey"><strong>${n} мин</strong> <b>${how}</b><p>${d}</p></div><small>Время в пути от ЖК указано ориентировочно. Расстояние до пляжа зависит от выбранного спуска.</small></div>`}
const byView=(f,k)=>hasSea(f)&&(k===1||f.features.includes('Вид на город'))
document.addEventListener('toggle',event=>{
 const item=event.target
 if(!item.matches?.('details[name="buying"]')||!item.open)return
 $$('#faq details[open]').forEach(other=>{if(other!==item)other.open=false})
},true)

function budgetField(id){return `<select id="${id}" aria-label="Бюджет">${[20,8,10,12,16].map(n=>`<option value="${n}" ${budget==n?'selected':''}>${n===20?(id==='budget'?'Любой бюджет':'Любой'):'до '+n+' млн ₽'}</option>`).join('')}</select>`}
function list(){return flats.filter(f=>(!favoritesOnly||likes.has(f.number))&&(filter<0||f.bedrooms===filter)&&(budget===20||f.price_rub<=budget*1e6)&&(!exactFloor||exactFloor===f.floor)&&(!seaOnly||byView(f,+seaOnly))).sort((a,b)=>a[sorted]-b[sorted])}

function results(){let a=list();return `<div class="count">Найдено · ${a.length} ${btn('reset','Сбросить фильтры','line')}</div><div class="cards">${a.slice(0,size).map(card).join('')||`<p>${favoritesOnly?'В этой подборке нет сохранённых квартир. Нажмите на сердце в каталоге, чтобы добавить квартиру.':'Таких квартир нет. Измените бюджет или этаж.'}</p>`}</div>${a.length>size?btn('more','Показать ещё','pill more'):''}`}

function show(html,cls=''){closeDeck();dlg.className=cls;dlg.setAttribute('aria-label',cls==='navdlg'?'Меню сайта':cls==='light'?'Просмотр изображения':'Дом у моря');dlg.querySelector('article').innerHTML=html;if(!dlg.open)dlg.showModal();else{const icon=dlg.querySelector(".close svg");if(icon)icon.replaceWith(icon.cloneNode(true))}dlg.scrollTop=0}

const sections={place:locationPart,plans,pricing,progress}
function init(){
  coverDeck?.destroy();galleryDeck?.destroy();roomDeck?.destroy()
  scene=0

  $('[data-do=compare]').hidden=!comparable()
  $('#plans').innerHTML=plans()
  $('#pricing').innerHTML=pricing()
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
function updateList(){size=6;repaint('plans')}
const flat=n=>flats.find(f=>f.number===n)
function act(a,n=0){
 switch(a){
 case 'close':dlg.close();break
 case 'menu':menu();break
 case 'remoteInfo':$('#question-online').open=true;go('question-online');break
 case 'editContact':presentContact(lastRequest.type,lastRequest.number);break

 case 'toggleFilters':detailsOpen=!detailsOpen;repaint('plans');break
 case 'saved':favoritesOnly=!favoritesOnly;updateList();break
 case 'fav':likes.has(n)?likes.delete(n):likes.add(n);repaint('plans');if(dlg.open)$$('dialog .save').filter(b=>+b.dataset.id===n).forEach(b=>b.outerHTML=taste(flat(n)));break
 case 'largePlan':lightbox(selected.plans.map(p=>[p.local_path,({furnished:'С мебелью',unfurnished:'Без мебели',floor:'На этаже'})[p.type],selection(),ContentModel.planAlt(selected,p.type)]),face);break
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
 selected=flat(n);face=planIndex(selected)
 if(method===2&&!intent)setMode(0);else repaint('pricing')
 if(dlg.open)dlg.close();intent=false;repaint('plans');$('.chosen').scrollIntoView({block:'center',behavior:reduced()?'instant':'smooth'});break
 case 'askFlat':act('flatlead',n);break
 case 'rentalLead':case 'remoteLead':case 'offer':case 'flatlead':case 'lead':presentContact(a,n);break
 case 'compare':compareHomes();break

 case 'incl':show(`${tag('Во всех квартирах')}<h3>Чистовая отделка</h3>${rooms.map(([s,t,d],i)=>btn('viewroom',photo(s,t)+'<span><b>'+t+'</b><p>'+d+'</p></span>','row',i)).join('')}<small>Мебель в комплектацию не входит. Можно заказать отдельно.</small>`,'notes');break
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
 case 'flat':emit('plan-open');if(selected.number!==n)auto=true;openFlat(flat(n));repaint('pricing');break
 case 'drawing':openFlat(selected,n);break
 case 'payment':if(dlg.open)dlg.close();intent=false;repaint('plans');go('pricing');break
 }}
document.addEventListener('click',e=>{let b=e.target.closest('button,a');if(!b)return;if(b.hash&&b.getAttribute('href')?.startsWith('#')){e.preventDefault();go(b.hash.slice(1));return}if(b.dataset.do)act(b.dataset.do,+b.dataset.id)})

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
 if(pending)return
 if(type==='offer')emit('mortgage-discuss')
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
 const src=type==='rentalLead'?rooms[0][0]:sunset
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
 <button type="submit" class="checkRequest">Отправить заявку</button>
 <input hidden name="website" tabindex="-1" autocomplete="off"><small id="form-status" role="status" tabindex="-1"></small></form></div>`,'request')
 dlg.setAttribute('aria-label',heading)
 const form=$('#requestForm'),name=$('#contactName'),phone=$('#contactPhone'),consent=$('#contactOK')
 settings().then(config=>{
   if(config&&(!config.enabled||config.consentVersion!=='2026-12-16')){
     form.querySelector('button[type=submit]').disabled=true
     form.querySelector('#form-status').textContent='Приём заявок временно выключен. Позвоните +7 (952) 956-88-75.'
   }
 })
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
 form.addEventListener('submit',async event=>{
 event.preventDefault()
 draft.name=name.value
 formatInput(phone)
 const invalid=fields.filter(row=>!check(row))
 if(invalid.length){invalid[0][0].focus();return}
 if(pending)return
 const status=form.querySelector('#form-status'),submit=form.querySelector('[type=submit]')
 const payload={name:name.value.trim(),phone:'+'+digitsOnly(phone.value),consent:true,consentVersion:'2026-12-16',
   website:form.elements.website.value,channel:'Звонок',requestKind:({rentalLead:'rental',remoteLead:'remote'})[type]||'general'}
 if(details){
   Object.assign(payload,{lotId:apartment.id,lotPrice:apartment.price_rub,catalogVersion:CATALOG_VERSION,
     category:apartment.bedrooms?apartment.bedrooms+'k':'studio',requestKind:'plan',
     planView:apartment.plans[dlg.dataset.plan===String(apartment.number)?face:planIndex(apartment)].type})
   if(type==='offer'){
     const x=financial()
     payload.requestKind=x.full?'full':'calc'
     if(!x.full)payload.calculation={price:x.cost,cash:x.cash,capital:x.mat,term:years,rate,program:custom?'custom':['regional','family'][method]}
   }
 }
 const serialized=JSON.stringify(payload)
 if(previous?.payload!==serialized)previous={payload:serialized,key:crypto.randomUUID()}
 const attempt=previous
 pending=submit.disabled=true
 status.textContent='Передаём запрос на обработку…'
 const config=await settings()
 const captcha=await import('./lead-captcha.js').catch(()=>null)
 let failureMessage='Не удалось подтвердить приём. Повторите попытку или позвоните агентству.'
 try{
   if(config&&(!config.enabled||config.consentVersion!==payload.consentVersion)){
     failureMessage='Приём заявок временно выключен. Позвоните +7 (952) 956-88-75.'
     throw Error('disabled')
   }
    const send = (token, fallback) => fetch('api/lead.php', {method:'POST', credentials:'same-origin', cache:'no-store',
      headers:{'Content-Type':'application/json','X-Lead-Request':'1','Idempotency-Key':attempt.key},
      body:JSON.stringify({...payload, ...(token ? {captchaToken:token} : {}), ...(fallback ? {captchaFallback:fallback} : {})}),
      signal:AbortSignal.timeout(12000)});
    const response = await (captcha
      ? captcha.submitWithCaptcha(form, attempt, () => config, send)
      : send('', 'widget'));
    const result = await response.json();
    if (response.status !== 202 || result.ok !== true || !/^\d{8}-[a-f0-9]{16}$/.test(result.id)) {
      const messages = {422:'Проверьте имя, телефон, выбранную квартиру и отдельное согласие.',
        429:'Слишком много попыток. Попробуйте через 10 минут или позвоните агентству.',
        409:'Повторная отправка остановлена. Уточните приём запроса по телефону агентства.',
        503:'Приём через форму временно недоступен. Позвоните или напишите агентству.'};
      failureMessage = captcha?.captchaMessages[result.error] || {
        catalog_reload_required: 'Обновите страницу перед отправкой заявки на квартиру или свяжитесь с агентством.',
        price_mismatch: 'Стоимость в расчёте отличается от цены квартиры. Обновите страницу и проверьте условия.',
        catalog_price_changed: 'Цена или наличие квартиры изменились. Обновите страницу и проверьте предложение перед отправкой.',
        catalog_unconfirmed: 'Актуальность предложения пока уточняется. Свяжитесь с агентством для проверки.',
      }[result.error] || messages[response.status] || 'Запрос не принят. Позвоните или напишите агентству.';
      throw new Error('rejected');
    }
    status.textContent = 'Заявка принята';
    if(!result.duplicate && !attempt.analyticsEmitted){attempt.analyticsEmitted=true;document.dispatchEvent(new Event('dom:lead-accepted'));}
    draft.name=draft.phone=''
    form.replaceChildren(status)
  } catch(error) {
    status.textContent=captcha?.captchaMessages[error.message]||failureMessage
  } finally {
    pending=submit.disabled=false
    status.focus()
  }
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
addEventListener('pageshow',event=>{
 if(event.persisted&&CATALOG_VERSION)location.reload()
})
const navigate=()=>{
 const key=location.hash.slice(1)
 if(!key)return
 if(key==='remote'){$('#question-online').open=true}
 const alias={calculator:'pricing',location:'place',contact:'contacts','hero-section':'top',remote:'question-online','request-form':'contacts'}
 document.getElementById(alias[key]||key)?.scrollIntoView({behavior:'instant'})
}
navigate()
addEventListener('hashchange',navigate)

document.addEventListener('pointermove',e=>{
 const b=e.target.closest('button.tide')
 if(b && e.pointerType==='mouse') b.style.setProperty('--x',100*(e.clientX-b.getBoundingClientRect().left)/b.offsetWidth+'%')
})

})()
