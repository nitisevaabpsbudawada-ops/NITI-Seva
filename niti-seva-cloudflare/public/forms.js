(function () {
  'use strict';
  var FALLBACK = ' Your entries are still here. Please try again, or contact the School Office on 9493440823.';
  var forms = Array.prototype.slice.call(document.querySelectorAll('form[action="/api/submit"]'));
  var widgets = new Map();
  var formToken = null;

  function loadToken() {
    formToken = fetch('/api/token', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .then(function (d) { if (!d.token) throw new Error(); return d.token; })
      .catch(function () { return null; });
    return formToken;
  }
  loadToken();

  window.onTurnstileLoad = function () {
    var siteKey = window.NITI_CONFIG && window.NITI_CONFIG.turnstileSiteKey;
    if (!siteKey || siteKey.indexOf('REPLACE_') === 0 || !window.turnstile) {
      forms.forEach(function (form) { show(form, false, 'The form security check is not configured yet. Please contact the School Office.'); });
      return;
    }
    forms.forEach(function (form) {
      widgets.set(form, window.turnstile.render(form.querySelector('.turnstile-slot'), {
        sitekey: siteKey,
        action: form.getAttribute('name'),
        size: 'flexible'
      }));
    });
  };

  function show(form, ok, text) {
    var el = form.querySelector('.form-status');
    el.className = 'form-status ' + (ok ? 'ok' : 'error');
    el.textContent = text;
  }

  forms.forEach(function (form) {
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      var button = form.querySelector('.submit');
      if (button.disabled) return;
      var fields = Object.fromEntries(new FormData(form));
      var honeypot = fields['bot-field'] || '';
      var turnstileToken = fields['cf-turnstile-response'] || '';
      delete fields['bot-field'];
      delete fields['cf-turnstile-response'];
      if (!turnstileToken) {
        show(form, false, 'Please complete the security check above the button, then send again.');
        return;
      }
      var label = button.textContent;
      button.disabled = true;
      button.textContent = 'Sending…';
      show(form, true, '');
      try {
        var response = await fetch('/api/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            form: form.getAttribute('name'), fields: fields, honeypot: honeypot,
            formToken: await formToken || await loadToken(), turnstileToken: turnstileToken
          })
        });
        var data = await response.json().catch(function () { return {}; });
        if (response.ok && data.ok) {
          form.reset();
          show(form, true, data.message);
        } else {
          if (data.code === 'token') loadToken();
          show(form, false, (data.message || 'We could not send your form.') + FALLBACK);
        }
      } catch (e) {
        show(form, false, 'We could not reach the server.' + FALLBACK);
      } finally {
        button.disabled = false;
        button.textContent = label;
        if (window.turnstile && widgets.has(form)) window.turnstile.reset(widgets.get(form));
      }
    });
  });
})();
