import {offerForLot} from '../scripts/realty-schema.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {siteOrigin,seoHTML,indexingFiles,SEO_PAGES,pageURL,validateSEO} from '../scripts/seo.mjs';
assert.equal(siteOrigin(''),'');assert.throws(()=>siteOrigin('','production'));
for(const value of ['http://anyara.ru','https://localhost','https://127.0.0.1','https://example.com','https://example.test','https://test.ru','https://anyara.ru/path','https://anyara.ru/?a','https://anyara.ru/#a','https://user@anyara.ru','https://anyara.ru:8443',' https://anyara.ru'])assert.throws(()=>siteOrigin(value),value);
// Only the rendering layer sees this isolated fixture origin; production validation rejects it.
const origin='https://example.test',tmp=fs.mkdtempSync(path.join(os.tmpdir(),'seo-fixture-'));
try{
 const files=indexingFiles(origin);for(const [name,text] of Object.entries(files))fs.writeFileSync(path.join(tmp,name),text);
 execFileSync('python3',['-c',`import xml.etree.ElementTree as E,sys; r=E.parse(sys.argv[1]).getroot(); assert [x[0].text for x in r]==["https://example.test/"]`,path.join(tmp,'sitemap.xml')]);
 assert.ok(files['robots.txt'].includes(origin+'/sitemap.xml'));assert.deepEqual(Object.keys(indexingFiles('')),['robots.txt']);
 const titles=[],descriptions=[];
 for(const file of SEO_PAGES){const source=fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');titles.push(source.match(/<title>(.*?)<\/title>/s)[1]);descriptions.push(source.match(/<meta name="description" content="(.*?)"/)[1]);
 const built=seoHTML(source,file,origin);
 assert.equal(built.includes('<meta name="robots" content="noindex,follow">'),file!=='index.html');assert.ok(built.includes(`href="${pageURL(origin,file)}"`));assert.equal((built.match(/rel="canonical"/g)||[]).length,1);assert.doesNotMatch(seoHTML(source,file,''),/rel="canonical"|property="og:url"|property="og:image"/);
 const ld=JSON.parse(built.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]);assert.equal(ld['@graph'].length,file==='index.html'?34:5);assert.equal(ld['@graph'][0].taxID,'366210396814');assert.equal(ld['@graph'][4].about['@id'],origin+'/#complex');assert.doesNotMatch(JSON.stringify(ld),/AggregateRating|Review|RealEstateAgent|Product/);assert.ok(built.includes('content="image/jpeg"'));}
 assert.equal(new Set(titles).size,3);assert.equal(new Set(descriptions).size,3);
 console.log('PASS SEO: HTTPS validation/fail-closed, three self canonicals, robots and parsed XML sitemap; local build has no invented origin');
}finally{fs.rmSync(tmp,{recursive:true,force:true})}

const originals=JSON.parse(fs.readFileSync(new URL('./seo-originals.json',import.meta.url)));
const {createHash}=await import('node:crypto');
const M=(await import('../content-model.js')).default;
const apartments=JSON.parse(fs.readFileSync(new URL('../data/apartments.json',import.meta.url)));
assert.equal(Object.keys(originals).length,60);assert.equal(apartments.length,28);assert.equal(apartments.flatMap(a=>a.plans).length,84);
for (const site of [origin, '']) {
  const generated = seoHTML(fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8'), 'index.html', site);
  const nodes = JSON.parse(generated.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1])['@graph'];
  const byId = new Map(nodes.map(node => [node['@id'], node]));
  assert.equal(byId.size, nodes.length);
  const page = nodes.find(node => [node['@type']].flat().includes('WebPage'));
  assert.equal(page.offers.length, apartments.length);
  const definitions = [...nodes, ...page.offers];
  assert.equal(new Set(definitions.map(node => node['@id'])).size, definitions.length);
  assert.doesNotMatch(JSON.stringify(nodes), /sadovoe-kolco|source_url|subjectOf|"url":"[^"]+apartment-/);
  const list = byId.get(page.mentions['@id']);
  assert.equal(list['@type'], 'ItemList');
  assert.equal(list.numberOfItems, apartments.length);
  const linkedUnits = list.itemListElement.map(ref => byId.get(ref['@id']));
  assert.deepEqual(linkedUnits.map(unit => unit.identifier), apartments.map(row => row.id));
  for (const [i, unit] of linkedUnits.entries()) {
    const row = apartments[i];
    assert.equal(unit['@type'], 'Apartment');
    assert.equal(unit.containedInPlace['@id'], page.about['@id']);
    assert.deepEqual(unit.floorSize, {'@type':'QuantitativeValue', value:row.area_m2, unitCode:'MTK'});
    assert.equal(unit.floorLevel, String(row.floor));
    assert.equal(unit.numberOfBedrooms, row.bedrooms);
    assert.equal(unit.name, M.plans([row])[0].title);
    const offer = page.offers.find(offer => offer.itemOffered['@id'] === unit['@id']);
    if (!row.developer_availability) {
      assert.equal(offer, undefined);
      continue;
    }
    assert.deepEqual(offer, {'@type':'Offer', '@id':site ? site + '/#offer-' + row.id : '_:offer-' + row.id,
      itemOffered:{'@id':unit['@id']}, price:row.price_rub, priceCurrency:'RUB',
      availability:'https://schema.org/' + row.developer_availability});
    assert.doesNotMatch(JSON.stringify(unit), /seller|numberOfRooms/);
  }
}
const localId = key => ({'@id':'_:' + key});
assert.equal(offerForLot({...apartments[0], developer_availability:undefined}, localId), null);
assert.equal(offerForLot({...apartments[0], snapshot_date:undefined}, localId), null);
assert.equal(offerForLot({...apartments[0], developer_availability:'SoldOut'}, localId).availability, 'https://schema.org/SoldOut');
for(const [src,sha] of Object.entries(originals)){const buffer=fs.readFileSync(new URL('../'+src,import.meta.url));assert.equal(createHash('sha256').update(buffer).digest('hex'),sha);const derivative=src.replace(/\.svg$/,'.preview.webp');const bytes=fs.readFileSync(new URL('../'+derivative,import.meta.url));assert.equal(bytes.toString('ascii',8,12),'WEBP');assert.ok(bytes.length<buffer.length);}
for(const p of M.plans(apartments))for(const v of Object.keys(M.views)){const asset=p.plans.find(a=>a.type===v),html=M.card(p,v);assert.ok(html.includes('src="'+M.previewPath(asset)+'"'));assert.ok(html.includes('href="'+asset.local_path+'"'));assert.ok(html.includes(M.rub(p.price)));}
console.log('PASS 60 immutable SHA originals, lighter lossless previews, all 28×3 modes and real original fallback links');

const sharp=(await import('sharp')).default;
const og=await sharp(new URL('../assets/og-project.jpg',import.meta.url).pathname).metadata();assert.deepEqual([og.width,og.height,og.format],[1200,630,'jpeg']);
// Test complete production metadata in a disposable QA directory, never dist.
const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'seo-complete-'));
try{for(const file of SEO_PAGES)fs.writeFileSync(path.join(fixture,file),seoHTML(fs.readFileSync(new URL('../'+file,import.meta.url),'utf8'),file,origin));for(const [file,content] of Object.entries(indexingFiles(origin)))fs.writeFileSync(path.join(fixture,file),content);await validateSEO(fixture,origin);fs.writeFileSync(path.join(fixture,'robots.txt'),'User-agent: *\nDisallow: /');await assert.rejects(validateSEO(fixture,origin));}finally{fs.rmSync(fixture,{recursive:true,force:true});}
const {buildRelease}=await import('../scripts/build-release.mjs');
const builtIndex=fs.readFileSync(new URL('../dist/index.html',import.meta.url));await assert.rejects(buildRelease({target:'production',siteUrl:''}));await assert.rejects(buildRelease({target:'production',siteUrl:'https://example.test'}));assert.deepEqual(fs.readFileSync(new URL('../dist/index.html',import.meta.url)),builtIndex);
console.log('PASS full fixture consistency, tampered robots rejection, actual JPEG dimensions/MIME and production fail-closed preserves dist');
