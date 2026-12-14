const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {chromium, devices} = require('playwright');

const [site, origin, host, ...modes] = process.argv.slice(2);
const selectors = {
  house: {form:'#request-form', name:'#name-input', phone:'#phone-input', consent:'#consent-input', send:'#submit-btn', pending:'#form-status', error:'#form-status'},
  garden: {open:'footer [data-contact]', form:'.rq-form', name:'#rq-name', phone:'#rq-phone', consent:'#rq-consent', send:'#rq-submit', pending:'.rq-success h3', error:'#rq-submit-error'},
  yu: {open:'.yu-header-apply', form:'.yc-form', name:'#yc-name', phone:'#yc-phone', consent:'#yc-consent', send:'.yc-form .yc-submit', pending:'.yc-success-title', error:'.yc-status'}
}[site];

async function scenario(browser, mode) {
  const page = await browser.newPage({...devices['iPhone 13']});
  const body = [];
  let committed;
  try {
    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === origin) {
        const isLead = request.method() === 'POST' && /\/api\/leads?\.php$/.test(url.pathname);
        if (isLead) {
          body.push({data: request.postDataJSON(), key: request.headers()['idempotency-key']});
          if (mode === 'loss' && !committed) {
            const response = await route.fetch();
            committed = await response.json();
            assert.ok(response.ok() && committed.id && committed.delivery === 'pending');
            return route.abort('connectionreset');
          }
        }
        if (mode === 'module' && /\/lead-captcha\.js$/.test(url.pathname)) return route.abort();
        if (mode === 'settings' && (url.pathname === '/api/form-status.php' || url.searchParams.has('captcha'))) {
          return route.fulfill({status:503, json:{error:'fixture'}});
        }
        return route.continue();
      }
      if (url.hostname !== 'smartcaptcha.cloud.yandex.ru' || mode === 'widget') return route.abort();
      await route.fulfill({contentType:'application/javascript', body:`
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
            if ('${mode}' === 'silent') return;
            if (['network', 'loss'].includes('${mode}')) return this.listeners['network-error']();
            const button = document.createElement('button');
            button.type = 'button'; button.textContent = 'Синтетическое задание';
            button.onclick = () => this.callback('fixture-valid:${host}:' + crypto.randomUUID().replaceAll('-', ''));
            const cancel = document.createElement('button');
            cancel.type = 'button'; cancel.textContent = 'Закрыть проверку';
            cancel.onclick = () => this.listeners['challenge-hidden']();
            this.overlay.append(button, cancel);
            this.overlay.classList.add('SmartCaptcha-Overlay_visible');
            this.listeners['challenge-visible']();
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
    await page.locator(selectors.phone).fill(site === 'yu' ? '+70000000000' : '0000000000');
    await page.locator(selectors.consent).check();
    const success = page.locator(selectors.pending);
    if (site !== 'house') {
      // Заголовок уже есть в скрытой панели до отправки.
      assert.equal(await success.isVisible(), false);
      console.log(site, mode, 'до POST: текст успеха в скрытой панели', (await success.textContent()) === 'Заявка принята');
    }
    const responses = [];
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.origin === origin && response.request().method() === 'POST' && /\/api\/leads?\.php$/.test(url.pathname)) {
        responses.push(response);
      }
    });
    await page.locator(selectors.send).click();
    if (mode === 'normal') {
      await page.getByRole('button', {name:'Закрыть проверку'}).click();
      await page.waitForFunction(selector => /Проверка не пройдена/.test(document.querySelector(selector)?.textContent), selectors.error);
      assert.equal(body.length, 0);
      assert.equal(await page.locator(selectors.name).inputValue(), name);
      await page.locator(selectors.send).click();
      const challenge = page.getByRole('button', {name:'Синтетическое задание'});
      await challenge.waitFor();
      if (site !== 'house') assert.equal(await challenge.evaluate(node => Boolean(node.closest('dialog[open]'))), true);
      // The technical widget timeout must never cancel a visible challenge.
      await page.waitForTimeout(4250);
      assert.equal(body.length, 0);
      await challenge.press('Enter');
    }
    if (mode === 'loss') {
      await page.waitForFunction(selector => /Не удалось подтвердить|Подтверждение приёма не получено|Нет подтверждения от сервера/.test(document.querySelector(selector)?.textContent), selectors.error);
      assert.equal(await page.locator(selectors.name).inputValue(), name);
      assert.equal(await page.locator(selectors.consent).isChecked(), true);
      await page.locator(selectors.send).click();
    }
    await success.waitFor({state:'visible', timeout:12500});
    await page.waitForFunction(selector => /^Заявка принята$/.test(document.querySelector(selector)?.textContent), selectors.pending, {timeout: 12500});
    assert.equal(responses.length, 1);
    assert.ok(responses[0].ok());
    const receipt = await responses[0].json();
    assert.ok(receipt.id && receipt.delivery === 'pending');
    assert.equal(receipt.duplicate, mode === 'loss');
    if (mode === 'loss') assert.equal(receipt.id, committed.id);
    assert.equal(body.length, mode === 'loss' ? 2 : 1);
    assert.equal(body[0].data.captchaFallback, mode === 'normal' ? undefined : mode === 'settings' ? 'settings' : 'widget');
    assert.equal(Boolean(body[0].data.captchaToken), mode === 'normal');
    if (mode === 'loss') assert.deepEqual(body[1], body[0]);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1), true);
    console.log(`PASS ${site}: mobile form ${mode}`);
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch();
  try {
    for (const mode of modes.length ? modes : ['normal']) await scenario(browser, mode);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
