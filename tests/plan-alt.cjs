const assert = require('node:assert/strict');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const model = require('../content-model.js');
const html = fs.readFileSync(process.argv[2] || 'index.html','utf8');
const lots = JSON.parse(html.match(/<script id="site-data" type="application\/json">(.*?)<\/script>/s)[1]).apartments;
const updated = execFileSync('php',['-r',String.raw`
require 'api/catalog-view.php';
[$html,$lots]=json_decode(stream_get_contents(STDIN),true);
echo DomCatalog\describePlans($html,$lots);`], {input:JSON.stringify([html,lots]),encoding:'utf8'});
const cards = [...updated.matchAll(/<a class="plan-thumb"[^>]+data-id="([^"]+)"[^>]*>\s*<img [^>]+alt="([^"]+)"/g)];
assert.ok(cards.length>0);
for(const [,id,alt] of cards) {
 const lot=lots.find(p=>String(p.id)===id);
 assert.equal(alt,model.planAlt(lot,'furnished'));
}
for(const p of model.plans(lots)) {
 for(const [view,label] of Object.entries({furnished:'с мебелью',unfurnished:'без мебели',floor:'на этаже'})) {
  const alt=model.planAlt(p,view);
  assert.ok(alt.includes(label)&&alt.includes('№ '+p.number+', '+p.area_m2.toLocaleString('ru-RU')+' м²'));
  assert.ok(model.card(p,view).includes('alt="'+model.esc(alt)+'"'));
 }
}
console.log('PASS',cards.length,'server cards,',lots.length*3,'plan variants');
