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

async function tokenFor(form, cfg) {
  if (cfg?.captchaRequired !== true && cfg?.captchaRequired === false) return '';
  if (!cfg?.siteKey) throw new Error('captcha_unavailable');
  const api = await loadWidget();
  if (!form.isConnected) throw new Error('captcha_unavailable');
  const mount = document.createElement('div');
  form.append(mount);
  let id;
  let timer;
  const subscriptions = [];
  try {
    return await new Promise((resolve, reject) => {
      const fail = code => reject(new Error(code));
      timer = setTimeout(() => fail('captcha_unavailable'), 180000);
      id = api.render(mount, {sitekey: cfg.siteKey, invisible: true, callback: resolve});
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
