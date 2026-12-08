export const captchaMessages = {
  captcha_rejected: 'Проверка не пройдена. Повторите отправку.',
  captcha_required: 'Для отправки пройдите проверку.',
  captcha_unavailable: 'Сервис проверки временно недоступен. Данные сохранены в форме. Попробуйте позже.'
};

let loading;
function loadWidget() {
  if (window.smartCaptcha) return Promise.resolve(window.smartCaptcha);
  if (!loading) loading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const callback = '__siteLeadCaptchaReady';
    const finish = error => {
      clearTimeout(timer);
      delete window[callback];
      script.onerror = null;
      if (error || !window.smartCaptcha) {
        script.remove();
        loading = undefined;
        reject(new Error('captcha_unavailable'));
      } else {
        resolve(window.smartCaptcha);
      }
    };
    const timer = setTimeout(() => finish(true), 8000);
    window[callback] = () => finish(false);
    script.onerror = () => finish(true);
    script.src = 'https://smartcaptcha.cloud.yandex.ru/captcha.js?render=onload&onload=' + callback;
    document.head.append(script);
  });
  return loading;
}

// SmartCaptcha appends its advanced iframe to body. A separate modal host keeps
// that challenge above the form and reachable by keyboard when the form is modal.
function challengeHost(form, overlays, cancel) {
  if (!form.closest('dialog[open]')) return null;
  const overlay = [...document.body.children].find(node => node.classList.contains('SmartCaptcha-Overlay')
    && !overlays.has(node));
  if (!overlay) return null;
  const host = document.createElement('dialog');
  host.setAttribute('aria-label', 'Проверка отправки заявки');
  Object.assign(host.style, {
    position:'fixed', inset:'0', width:'100%', height:'100%', maxWidth:'none', maxHeight:'none',
    margin:'0', padding:'0', border:'0', background:'transparent', overflow:'visible'
  });
  document.body.append(host);
  if (typeof host.moveBefore === 'function') host.moveBefore(overlay, null);
  else host.append(overlay); // Reparent before execute, while the iframe is initializing.
  host.addEventListener('cancel', event => {
    event.preventDefault();
    cancel();
  });
  const show = () => {
    if (!host.open) host.showModal();
  };
  const observer = new MutationObserver(() => {
    if (overlay.classList.contains('SmartCaptcha-Overlay_visible')) show();
  });
  observer.observe(overlay, {attributes:true, attributeFilter:['class']});
  return {
    show,
    remove() {
      observer.disconnect();
      if (host.open) host.close();
      host.remove();
    }
  };
}

async function tokenFor(form, cfg) {
  if (cfg?.captchaRequired === false) return '';
  if (!cfg?.siteKey) throw new Error('captcha_unavailable');
  const api = await loadWidget();
  if (!form.isConnected) throw new Error('captcha_unavailable');
  const mount = document.createElement('div');
  form.append(mount);
  let id;
  let timer;
  let host;
  const subscriptions = [];
  try {
    return await new Promise((resolve, reject) => {
      const fail = code => reject(new Error(code));
      timer = setTimeout(() => fail('captcha_unavailable'), 180000);
      const overlays = new Set(document.body.querySelectorAll(':scope > .SmartCaptcha-Overlay'));
      id = api.render(mount, {sitekey: cfg.siteKey, invisible: true, callback: resolve});
      host = challengeHost(form, overlays, () => fail('captcha_rejected'));
      if (host) {
        subscriptions.push(api.subscribe(id, 'challenge-visible', host.show));
      }
      for (const [event, code] of [
        ['network-error', 'captcha_unavailable'], ['javascript-error', 'captcha_unavailable'],
        ['token-expired', 'captcha_rejected'], ['challenge-hidden', 'captcha_rejected']
      ]) {
        subscriptions.push(api.subscribe(id, event, () => {
          // A successful callback and challenge-hidden can arrive in the same rendering cycle.
          if (event === 'challenge-hidden') setTimeout(() => fail(code), 0);
          else fail(code);
        }));
      }
      api.execute(id);
    });
  } finally {
    clearTimeout(timer);
    try {
      subscriptions.forEach(unsubscribe => unsubscribe?.());
      if (id !== undefined) api.destroy(id);
    } finally {
      host?.remove();
      mount.remove();
    }
  }
}

export async function captchaSettings(endpoint) {
  const response = await fetch(endpoint, {cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(6000)});
  if (!response.ok) throw new Error('captcha_unavailable');
  return response.json();
}

/** Replay a potentially committed request first, with its original key and token. */
export async function submitWithCaptcha(form, attempt, settings, send) {
  if (attempt.replay) {
    const response = await send(attempt.captchaToken);
    const result = await response.clone().json().catch(() => ({}));
    if (!['captcha_required', 'captcha_rejected'].includes(result.error || result.code)) return response;
    attempt.replay = false;
  }
  attempt.captchaToken = await tokenFor(form, await settings());
  attempt.replay = true;
  const response = await send(attempt.captchaToken);
  const result = await response.clone().json().catch(() => ({}));
  if (['captcha_required', 'captcha_rejected', 'captcha_unavailable'].includes(result.error || result.code)) {
    attempt.replay = false;
  }
  return response;
}
