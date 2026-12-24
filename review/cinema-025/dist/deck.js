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

