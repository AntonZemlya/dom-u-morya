const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {chromium, devices} = require('playwright');

const [site, origin, host] = process.argv.slice(2);
const selectors = {
  house: {form:'#request-form', name:'#name-input', phone:'#phone-input', consent:'#consent-input', send:'#submit-btn', pending:'#form-status', error:'#form-status'},
  garden: {open:'footer [data-contact]', form:'.rq-form', name:'#rq-name', phone:'#rq-phone', consent:'#rq-consent', send:'#rq-submit', pending:'#rq-receipt', error:'#rq-submit-error'},
  yu: {open:'.yu-header-apply', form:'.yc-form', name:'#yc-name', phone:'#yc-phone', consent:'#yc-consent', send:'.yc-form .yc-submit', pending:'.yc-success p', error:'.yc-status'}
}[site];

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({...devices['iPhone 13']});
    await page.route(url => url.origin !== origin, async route => {
      if (new URL(route.request().url()).hostname !== 'smartcaptcha.cloud.yandex.ru') return route.abort();
      await route.fulfill({contentType:'application/javascript', body:`
        window.tokenMode = 'outage';
        window.smartCaptcha = {
          render(element, options) {
            if (!options.invisible || !element.closest('form')) throw new Error('invisible config');
            this.callback = options.callback; this.listeners = {};
            this.overlay = document.createElement('div');
            this.overlay.className = 'SmartCaptcha-Overlay';
            document.body.append(this.overlay);
            return 0;
          },
          subscribe(id, event, callback) { this.listeners[event] = callback; return () => {}; },
          execute() {
            if (window.tokenMode === 'outage') return this.listeners['network-error']();
            const button = document.createElement('button');
            button.type = 'button'; button.textContent = 'Синтетическое задание';
            button.onclick = () => this.callback('fixture-valid:${host}:' + crypto.randomUUID().replaceAll('-', ''));
            this.overlay.append(button);
            this.overlay.classList.add('SmartCaptcha-Overlay_visible');
            button.focus();
          },
          destroy() { this.overlay.remove(); }
        };
        window.__siteLeadCaptchaReady();
      `});
    });
    await page.goto(origin+'/?form-qa=1', {waitUntil:'domcontentloaded'});
    if (selectors.open) await page.locator(selectors.open).first().click();
    const trap = page.locator(selectors.form+' [name=lead_aux]');
    assert.equal(await trap.count(), 1);
    assert.equal(await trap.isVisible(), false);
    assert.equal(await trap.getAttribute('tabindex'), '-1');
    assert.equal(await trap.getAttribute('autocomplete'), 'off');
    const name = 'Синтетический браузер ' + randomUUID();
    await page.locator(selectors.name).fill(name);
    // Browser autofill replaces the whole value and emits an input event.
    await page.locator(selectors.phone).fill(site === 'yu' ? '+70000000000' : '0000000000');
    await page.locator(selectors.consent).check();
    await page.locator(selectors.send).click();
    await page.waitForFunction(selector => /Сервис проверки временно недоступен/.test(document.querySelector(selector)?.textContent), selectors.error);
    assert.equal(await page.locator(selectors.name).inputValue(), name);
    assert.equal(await trap.inputValue(), '');
    await page.evaluate(() => { window.tokenMode = 'valid'; });
    await page.locator(selectors.send).click();
    const challenge = page.getByRole('button', {name:'Синтетическое задание'});
    await challenge.waitFor();
    if (site !== 'house') {
      assert.equal(await challenge.evaluate(node => Boolean(node.closest('dialog[open]'))), true);
    }
    await challenge.press('Enter');
    await page.waitForFunction(selector => /Доставка уведомлений продолжается/.test(document.querySelector(selector)?.textContent), selectors.pending);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1), true);
    console.log(`PASS ${site}: mobile form, autofill, keyboard, simulated challenge and retained input`);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
