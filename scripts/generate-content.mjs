import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import M from '../content-model.js';
import {browserLots, catalogMarkup, calculatorDefaults} from './catalog-presentation.mjs';
const root=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
const read=n=>JSON.parse(fs.readFileSync(path.join(root,'data',n+'.json'),'utf8'));
const apartments=read('apartments'),media=read('media'),groups=read('plan-groups');
// Provenance stays in data/*.json; the browser only receives local asset paths.
const publicApartments = browserLots(apartments);
const publicPhoto = ({id, title, src, width, height, srcset, variants}) => ({
  id, title, src, width, height, srcset, variants,
});
const publicMedia = {
  gallery: media.gallery.map(publicPhoto),
  construction: media.construction.map(({month, title, images}) => ({
    month, title, images: images.map(publicPhoto),
  })),
};
// The same photo may appear inline, enlarged or as a smaller derivative.
const imageAlt=read('image-alt');
const snapshotDate = apartments.map(lot => lot.snapshot_date).sort().at(-1);

let html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const original=html;
const fonts=fs.readFileSync(path.join(root,'assets/fonts/fonts.css'),'utf8').replace(/url\(([^)]*)\)/g,(_,url)=>'url('+path.posix.normalize('assets/fonts/'+url)+')');
const fontRegion=/<!-- PERFORMANCE:fonts:start -->[\s\S]*?<!-- PERFORMANCE:fonts:end -->/;
const withFonts=page=>page.replace(fontRegion,'<!-- PERFORMANCE:fonts:start -->\n<style id="local-fonts">\n'+fonts+'</style>\n<!-- PERFORMANCE:fonts:end -->');
html=withFonts(html);
// One authored footer; checked-in HTML stays fully usable without JavaScript.
const footer=fs.readFileSync(path.join(root,'templates/footer.html'),'utf8').trimEnd();
const withFooter=(page,name)=>{
 const region=/<!-- CONTENT:footer:start -->[\s\S]*?<!-- CONTENT:footer:end -->/;
 if(!region.test(page))throw Error('Missing shared footer region: '+name);
 return page.replace(region,`<!-- CONTENT:footer:start -->\n${footer}\n<!-- CONTENT:footer:end -->`);
};

const documents=['privacy.html','consent-analytics.html'] // Personal consent is pinned as a complete document.
.map(name=>{
 const original=fs.readFileSync(path.join(root,name),'utf8');return {name,original,html:withFonts(withFooter(original,name))};
});
const region=(name,text)=>{const re=new RegExp(`<!-- CONTENT:${name}:start -->[\\s\\S]*?<!-- CONTENT:${name}:end -->`);if(!re.test(html))throw Error('Missing region '+name);html=html.replace(re,`<!-- CONTENT:${name}:start -->\n${text}\n<!-- CONTENT:${name}:end -->`);};
region('catalog',catalogMarkup(apartments,groups.length));
html=html.replace(/<img [^>]+>/g,tag=>{
 const src=tag.match(/\bsrc="([^"]+)"/)?.[1];
 if(!src || src.includes('/plans/') || tag.includes('alt=""'))return tag;
 const alt=imageAlt[src.replace(/-640\.webp$/, '-1000.webp')];
 if(!alt)throw Error('Missing description: '+src);
 return tag.replace(/alt="[^"]*"/,'alt="'+M.esc(alt)+'"');
});
region('payload',`<script id="site-data" type="application/json">${JSON.stringify({snapshot_date:snapshotDate,apartments:publicApartments,imageAlt,media:publicMedia}).replace(/</g,'\\u003c')}</script>`);
const calculator = calculatorDefaults(apartments);
for (const [id, value] of Object.entries(calculator.labels)) {
 html = html.replace(new RegExp(`(<(?:span|div) id="${id}"[^>]*>)[\\s\\S]*?(</(?:span|div)>)`), (_, a, b) => a + value + b);
}
for (const [id, input] of Object.entries(calculator.inputs)) {
 html = html.replace(new RegExp(`<input type="range"[^>]*id="${id}"[^>]*>`), () => input);
}
const paths=[...new Set([...apartments.flatMap(a=>a.plans.map(p=>p.local_path)),...media.gallery.flatMap(m=>m.variants.map(v=>v.src)),...media.construction.flatMap(m=>m.images.flatMap(i=>i.variants.map(v=>v.src)))])].sort();
const manifest='// Generated from canonical data, never from a recursive directory glob.\nexport const CONTENT_FILES = Object.freeze('+JSON.stringify(paths,null,2)+');\n';
if(process.argv.includes('--check')){
 if(html!==original||documents.some(d=>d.html!==d.original)||manifest!==fs.readFileSync(path.join(root,'scripts/content-files.mjs'),'utf8'))throw Error('Generated content/footer is stale: npm run content');
 console.log('PASS generated HTML, shared footer on legal pages, embedded data, calculator baseline and media allowlist');
}else{fs.writeFileSync(path.join(root,'index.html'),html);for(const d of documents)fs.writeFileSync(path.join(root,d.name),d.html);fs.writeFileSync(path.join(root,'scripts/content-files.mjs'),manifest);console.log('Generated canonical content and shared footer on legal pages');}
