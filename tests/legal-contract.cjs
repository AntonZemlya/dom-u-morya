const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
// Pin the reviewed article separately from generated fonts, navigation and footer.
const editions = {
  'privacy.html':'b5a18c32e4922bbe3970079b96e5e557ef43d1f297904ef84984792e222c945a',
  'consent-personal-data.html':'f956b794910c24f1768a567cb8acfc681ba0c18e3b515ad264bb5c6e3ceb3f62',
};
module.exports=function legalContract(root){
 for(const [name,digest] of Object.entries(editions)){
  const html=fs.readFileSync(path.join(root,name),'utf8');
  const body=html.match(/<main[\s\S]*?<\/main>/)[0];
  assert.equal(createHash('sha256').update(body).digest('hex'),digest,name+': review changes to the legal text');
  for(const value of ['Саврасов','info@anyara.ru','366210396814','318366800035941','не более 30 дней','180 дней','рассыл'])assert.ok(body.includes(value),name+': '+value);
  assert.doesNotMatch(html,/azm1982|Telegram|SmartCaptcha|OpenStreetMap|smtp\.jino|STARTTLS|sales@|href="privacy.html"[^>]+target=/i);
  assert.equal((body.match(/class="legal-date"/g)||[]).length,1);
  assert.doesNotMatch(body,/<nav[^>]+legal-toc[^>]*>[^]*?class="legal-related"/);
 }
};
