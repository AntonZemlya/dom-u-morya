// Adapted from Rehab Profi ab3e365: versioned choice and epoch/abort lifecycle.
const DAY=86400000, tokenPattern=/^[a-f0-9]{64}$/;
export function validRecord(raw,c,now=Date.now()){
 try{const r=JSON.parse(raw);
  if(!r||r.schemaVersion!==c.schemaVersion||![c.analyticsConsentVersion,c.analyticsV3Version,c.previousAnalyticsConsentVersion].filter(Boolean).includes(r.consentVersion)||r.purpose!==c.purpose
   ||!['denied','granted','withdrawn'].includes(r.choice)||!Number.isFinite(r.time)||!Number.isFinite(r.expiry)
   ||r.time>now+300000||r.expiry<=now||r.expiry-r.time>c.preferenceTtlDays*DAY)return null;
  if(r.choice==='granted'&&(!tokenPattern.test(r.token)||!['allow','validate'].includes(r.operation)))return null;
  if(r.token&&!tokenPattern.test(r.token))return null;
  if('receiptRequested' in r&&typeof r.receiptRequested!=='boolean')return null;
  return r;
 }catch{return null;}
}
export function deploymentBlockers(c,host){return [!c.analyticsEnabled&&'deployment_off',!c.operatorPolicyApproved&&'policy_unapproved',
 !c.approvedProductionHosts.includes(host)&&'host_unapproved',!(Number.isSafeInteger(c.metricaCounterId)&&c.metricaCounterId>0)&&'counter_missing',
 !(c.consentEvidenceMode==='server-receipt'&&/^\/[a-z/-]+\.php$/.test(c.receiptEndpoint))&&'receipt_unavailable',
 !c.vendorPayloadReviewApproved&&'vendor_payload_unverified'].filter(Boolean);}
export function createConsentController({config:c,storage,clock=Date.now,onChange=()=>{},randomToken=()=>{
 const bytes=new Uint8Array(32);crypto.getRandomValues(bytes);return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}}){
 let record=null,storageAvailable=true,explicitAllowAt=null;
 const save=next=>{try{storage.setItem(c.preferenceKey,JSON.stringify(next));storageAvailable=true;record=next;return true;}
 catch{storageAvailable=false;record=null;return false;}};
 function read(){explicitAllowAt=null;if(record?.operation==='withdraw'&&!storageAvailable)return;try{record=validRecord(storage.getItem(c.preferenceKey),c,clock());storageAvailable=true;}catch{storageAvailable=false;record=null;}}
 read();return {
  takeAllowTime(){const at=explicitAllowAt;explicitAllowAt=null;return at;},
  get state(){return validRecord(JSON.stringify(record),c,clock())?.choice||'unknown';},get record(){return record;},get storageAvailable(){return storageAvailable;},
  refresh(){read();onChange();},
  choose(choice){if(!['denied','granted','withdrawn'].includes(choice))return false;
   // Keep an unconfirmed withdrawal capability until acknowledged; never re-enable on retry.
   if(choice==='granted'&&record?.operation==='withdraw')return false;
   if(choice==='granted'&&this.state==='granted'&&record.consentVersion===c.analyticsConsentVersion){
    // A pending receipt may already exist after a lost response. Retry the same token.
    if(record.operation==='allow'){explicitAllowAt=clock();onChange();}
    return true;
   }
   const time=clock(),next={schemaVersion:c.schemaVersion,consentVersion:c.analyticsConsentVersion,purpose:c.purpose,choice,time,expiry:time+c.preferenceTtlDays*DAY};
   if(choice==='granted'){next.token=randomToken();next.operation='allow';next.receiptRequested=false;}
   else if(record?.token&&(record.choice==='granted'||record.operation==='withdraw')&&(record.receiptRequested!==false||record.operation==='validate')){next.choice='withdrawn';next.time=record.time;next.expiry=record.expiry;next.consentVersion=record.consentVersion;next.token=record.token;next.operation='withdraw';if('receiptRequested' in record)next.receiptRequested=record.receiptRequested;}
   explicitAllowAt=choice==='granted'?time:null;const ok=save(next);if(!ok&&next.operation==='withdraw')record=next;onChange();return ok;
  },
  requested(token){if(this.state!=='granted'||record.token!==token)return false;
   // Persist BEFORE sending allow: even an aborted/lost response may have issued a receipt.
   return save({...record,receiptRequested:true});},
  confirm(token,r){if(this.state!=='granted'||record.token!==token)return false;
   // The server owns the original date and expiry; validation never extends them.
   explicitAllowAt=null;return save({...record,operation:'validate',receiptRequested:true,time:r.receivedAt,expiry:r.expiresAt});},
  withdrawn(token){if(record?.token!==token||record.operation!=='withdraw')return;const {token:_,operation:__,...next}=record;save(next);}
 };
}
// Fixed routes and a deliberately small attribution vocabulary. Unknown data fails closed.
// tag.js can read the real document, so filtering just the explicit hit is insufficient.
export const metricaPaths=Object.freeze(['/','/index.html','/privacy.html','/consent-personal-data.html','/consent-analytics.html']);
const allowedPaths=new Set(metricaPaths);
// These are channel/campaign labels, never visitor-supplied free text.
// Neutral lower-case campaign slugs; no clinic dictionary. Syntax cannot prove provenance.
function campaignLabel(value){return value.length<=96 && /^[a-z][a-z0-9_-]*$/.test(value)
 && !/[0-9]{10,}/.test(value) && !/(?:private|sentinel|token|password|secret|email|phone|firstname|lastname)/i.test(value);}
function directTerm(raw){
 // Accept UTF-8 only for keywords. A literal + is an operator only before a word.
 let term;
 try{term=decodeURIComponent(raw.replace(/\+/g,' '));}catch{return null;}
 term=term.replace(/(^| )\+(?=\p{L})/gu,'$1');
 if(term===''||term==='---autotargeting')return term;
 if(!/^[\p{L}\p{N}][\p{L}\p{N}_. -]{0,79}$/u.test(term)
    || /(?:private|sentinel|token|password|secret|email|phone|firstname|lastname)/i.test(term)
    || /\d{10}/.test(term.replace(/[_. -]/g,'')))return null;
 return term;
}
// Direct IDs are strings. Do not relax the digit limit for generic labels.
const directContent=/^g[1-9]\d{0,19}_a[1-9]\d{0,19}_r\d{1,10}$/;
function clickId(key,value){
 // Provider IDs are opaque; reject free text, phone-sized numbers and encoded data.
 // This validates the transport shape, not the provenance of a purported ad click.
 const numeric=/^[0-9]{1,9}$/.test(value)||/^[0-9]{12,24}$/.test(value);
 if(['yclid','ymclid','yzclid'].includes(key))return numeric;
 const format=key==='ysclid'?/^[a-z0-9]{5,32}$/:key==='gclid'?/^[A-Za-z0-9_-]{20,128}$/:/^[A-Za-z0-9_-]{5,64}$/;
 return numeric||(format.test(value)&&/[a-zA-Z]/.test(value)&&/[0-9]/.test(value)&&!/[0-9]{10,}/.test(value));
}
const clickKeys=new Set(['yclid','ysclid','gclid','yqrid','ymclid','yzclid']);
export function safeReferrer(raw,origin){
 if(!raw)return '';
 try{
  if(raw.length>512||/[\\\s%]/.test(raw))return null;
  const u=new URL(raw);
  if(u.href!==raw||!['https:','http:'].includes(u.protocol)||u.username||u.password||u.hash||u.port)return null;
  if(!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(u.hostname)||u.hostname.includes('xn--'))return null;
  if(u.search&&(u.origin!==origin||!safePage(u,origin,{referrer:''})))return null;
  // Arbitrary referral paths can contain names, tokens or private conversation IDs.
  if(u.pathname!=='/'&&!(u.origin===origin&&allowedPaths.has(u.pathname))&&
   !(/^https:\/\/(?:yandex\.ru|yandex\.com|ya\.ru)$/.test(u.origin)&&/^\/maps\/?$/.test(u.pathname)))return null;
  return u.origin===origin?new URL(u.pathname+u.search,origin).href:u.origin+'/';
 }catch{return null;}
}

// METRIKA-025. Never pass the original query or referrer to the counter.
function cleanSource(raw) {
  if (!raw) return '';
  try {
    const u = new URL(raw);
    if (/^https?:$/.test(u.protocol) && !u.username && !u.password && !u.port &&
        /^(?:[a-z0-9-]{1,63}\.)+[a-z]{2,24}$/.test(u.hostname) && !u.hostname.includes('xn--')) {
      return u.origin + '/';
    }
  } catch { /* No reliable source. */ }
  // An empty override may make the vendor read document.referrer again.
  return 'about:blank';
}

function cleanLanding(input, validate) {
  const clean = new URL(input.origin + input.pathname);
  const seen = new Set();
  for (const pair of input.search.slice(1).split('&')) {
    const key = pair.split('=', 1)[0];
    let name;
    try { name = decodeURIComponent(key).toLowerCase(); } catch { continue; }
    if (!/^(?:yclid|ymclid|ysclid|gclid|yqrid|yzclid|utm_(?:source|medium|campaign|content|term))$/.test(name)) continue;
    if (seen.has(name)) {
      clean.searchParams.delete(name);
      continue;
    }
    seen.add(name);
    // Учитываем закодированный дубль, но принимаем только каноническое имя.
    if (key !== name || !pair.includes('=') || pair.length > 1024 || /[\r\n\t?#]/.test(pair)) continue;
    const candidate = new URL(clean.origin + clean.pathname + '?' + pair);
    const record = validate(candidate);
    if (!record?.url) continue;
    const value = new URL(record.url).searchParams.get(name);
    if (value === null) continue;
    const digits = value.replace(/[_. -]/g, '');
    const direct = name === 'utm_content' && /^g[1-9]\d{0,19}_a[1-9]\d{0,19}_r\d{1,10}$/.test(value);
    if (!direct && /\d{10}/.test(digits) &&
        (name.startsWith('utm_') || !/^\d{12,24}$/.test(value))) continue;
    clean.searchParams.set(name, value);
  }
  return clean;
}
export function safePage(location, origin, context) {
  if (!context) return validatePage(location, origin, context);
  const route = {pathname: location.pathname, hash: location.hash, href: location.href, search: ''};
  const validate = page => validatePage(page, origin, {...context, referrer: ''});
  const result = validate(route);
  if (!result) return null;
  const clean = cleanLanding({origin, pathname: route.pathname, search: location.search || ''}, validate);
  return {...result, url: clean.href, referer: cleanSource(context.referrer)};
}

function validatePage(location,origin,context){
 // During the three-file release an older privacy.js may import the new core.
 // Keep its original query/hash block until the referrer-aware caller is installed.
 if(!context&&(location.search||location.hash))return null;
 const {referrer='',anchors=[]}=context||{};
 const path=location.pathname;
 if(!allowedPaths.has(path))return null;
 if(location.href){try{const u=new URL(location.href);if(u.protocol!=='https:'||u.username||u.password)return null;}catch{return null;}}
 // Only site-authored anchors (plus the neutral documented example) may be
 // visible to the tag. No arbitrary fragment/free text; native navigation stays intact.
 if(location.hash&&location.hash!=='#section'&&!anchors.includes(location.hash.slice(1)))return null;
 const referer=safeReferrer(referrer,origin);
 if(referer===null)return null;
 const search=location.search||'';
 if(search.length>1024)return null;
 const seen=new Set();
 let keyword;
 if(search){
  // Require the actual vendor-visible bytes to match the accepted representation:
  // URLSearchParams alone would quietly repair malformed escapes, duplicates, '+', etc.
  if(!/^\?[^?#]+$/.test(search))return null;
  for(const pair of search.slice(1).split('&')){
   if(pair.startsWith('utm_term=')){
    if(seen.has('utm_term'))return null;
    seen.add('utm_term');
    keyword=directTerm(pair.slice('utm_term='.length));
    if(keyword===null)return null;
    continue;
   }
   const match=/^([a-z_]+)=([A-Za-z0-9_.:/-]+)$/.exec(pair);
   if(!match||seen.has(match[1]))return null;
   const [,key,value]=match;seen.add(key);
   if(clickKeys.has(key)){if(!clickId(key,value))return null;}
   else if(key==='utm_source'){if(!campaignLabel(value))return null;}
   else if(key==='utm_medium'){if(!campaignLabel(value))return null;}
   else if(key==='utm_campaign'){if(!campaignLabel(value))return null;}
   else if(key==='utm_content'){if(!campaignLabel(value)&&!directContent.test(value))return null;}
   else if(key==='utm_referrer'){const url=value.includes('://')?value:'https://'+value+'/';if(safeReferrer(url,origin)!==url)return null;}
   else return null;
  }
 }
 const target=new URL(path+search,origin);
 if(keyword!==undefined&&target.searchParams.get('utm_term')!==keyword)target.searchParams.set('utm_term',keyword);
 return {url:target.href,title:'ЖК «Дом у моря»',referer};
}

export function createAnalyticsLifecycle({config:c,host,controller,adapter,evidence,page}){
 let epoch=0,pending=null,active=false,wanted=false,allowing=false,withdrawPending=null;
 const eligible=()=>controller.state==='granted'&&deploymentBlockers(c,host).length===0&&page()!==null;
 function stop(){++epoch;pending?.abort();pending=null;wanted=false;allowing=false;adapter.stop();active=false;}
 return {async sync(){
   const r=controller.record;
   if(r?.operation==='withdraw'){
    stop();
    // Repair the previous local-preview record, which could never send allow on
    // an unapproved loopback host. Unknown production receipts still need revocation.
    if(r.receiptRequested===false||(!('receiptRequested' in r)&&['localhost','127.0.0.1','[::1]'].includes(host)&&!c.approvedProductionHosts.includes(host))){controller.withdrawn(r.token);return;}
    if(withdrawPending){await withdrawPending;return controller.record?.operation==='withdraw'?this.sync():undefined;}
    withdrawPending=Promise.resolve().then(()=>evidence({action:'withdraw',token:r.token,purpose:c.purpose,consentVersion:r.consentVersion}))
     .then(()=>controller.withdrawn(r.token)).catch(()=>{}).finally(()=>{withdrawPending=null;});return withdrawPending;
   }
   const allowAt=r?.operation==='allow'?controller.takeAllowTime():null;
   if(!eligible()){stop();return;}
   // An explicit grant can supersede an in-flight validation of this pending token.
   if(wanted&&allowAt!==null&&!allowing)stop();
   if(wanted){if(active){const ticket=epoch;try{await evidence({action:'validate',token:r.token,purpose:c.purpose,consentVersion:r.consentVersion});}
    catch{if(ticket===epoch)stop();}}return;}wanted=true;
   const ticket=++epoch,abort=new AbortController();pending=abort;allowing=allowAt!==null;
   try{
    const payload={purpose:c.purpose,consentVersion:r.consentVersion,action:allowing?'allow':'validate',token:r.token};
    if(payload.action==='allow'){if(!controller.requested(r.token)){stop();return;}payload.clientTime=allowAt;}
    const receipt=await evidence(payload,abort.signal);
    if(ticket!==epoch||abort.signal.aborted||!eligible()||!controller.confirm(r.token,receipt))return;
    await adapter.start(abort.signal);
    if(ticket!==epoch||abort.signal.aborted||!eligible())return;
    active=true;pending=null;adapter.pageview(page());
   }catch{if(ticket===epoch)stop();}
  },stop,
  emit(name){if(!active||!eligible()){if(!eligible())stop();return false;}
   if(!c.allowedEvents.includes(name))return false;adapter.event(name);return true;},get active(){return active;}
 };
}
