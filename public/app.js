(function () {
  'use strict';

  // ── STORAGE & THEME ─────────────────────────────────────────────
  var STORAGE_KEY = 'envuelto-theme';
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function translate(name, fallback) {
    var value = root.getAttribute('data-i18n-' + name);
    return value || fallback;
  }

  function storedTheme() {
    try {
      var value = window.localStorage.getItem(STORAGE_KEY);
      return value === 'dark' || value === 'light' ? value : null;
    } catch (error) {
      return null;
    }
  }

  function currentTheme() {
    return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }

  function syncThemeControls() {
    var dark = currentTheme() === 'dark';
    var toggles = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < toggles.length; i += 1) {
      toggles[i].setAttribute('aria-pressed', dark ? 'true' : 'false');
      toggles[i].setAttribute('title', dark ? translate('theme-light-title', 'Switch to light mode') : translate('theme-dark-title', 'Switch to dark mode'));
    }
    var labels = document.querySelectorAll('[data-theme-label]');
    for (var j = 0; j < labels.length; j += 1) {
      labels[j].textContent = dark ? translate('theme-light', 'Light mode') : translate('theme-dark', 'Dark mode');
    }
  }

  function applyTheme(theme, persist) {
    root.setAttribute('data-theme', theme);
    if (persist) {
      try {
        window.localStorage.setItem(STORAGE_KEY, theme);
      } catch (error) {
        /* almacenamiento no disponible */
      }
    }
    syncThemeControls();
  }

  applyTheme(storedTheme() || (media && media.matches ? 'dark' : 'light'), false);

  if (media) {
    var onSchemeChange = function (event) {
      if (!storedTheme()) applyTheme(event.matches ? 'dark' : 'light', false);
    };
    if (media.addEventListener) media.addEventListener('change', onSchemeChange);
    else if (media.addListener) media.addListener(onSchemeChange);
  }

  document.addEventListener('click', function (event) {
    var toggle = event.target.closest ? event.target.closest('[data-theme-toggle]') : null;
    if (!toggle) return;
    event.preventDefault();
    applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', true);
  });

  // ── TOASTS ──────────────────────────────────────────────────────
  function wireToast(toast) {
    var dismissed = false;
    function dismiss() {
      if (dismissed) return;
      dismissed = true;
      toast.classList.add('is-leaving');
      window.setTimeout(function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 200);
    }
    var close = toast.querySelector('[data-toast-close]');
    if (close) close.addEventListener('click', dismiss);
    window.setTimeout(dismiss, 6500);
  }

  function showToast(message, type) {
    var stack = document.getElementById('toast-stack');
    if (!stack) return;
    var isError = type === 'error';
    var toast = document.createElement('div');
    toast.className = 'toast' + (isError ? ' is-error' : ' is-success');
    toast.setAttribute('role', isError ? 'alert' : 'status');
    toast.setAttribute('data-toast', '');
    toast.innerHTML = '<span class="toast-icon"><svg class="icon" aria-hidden="true" focusable="false"><use href="#i-'
      + (isError ? 'alert' : 'check-circle')
      + '"></use></svg></span><div class="toast-message"></div>'
      + '<button class="toast-close" type="button" data-toast-close aria-label="' + translate('close-toast', 'Close notification') + '">'
      + '<svg class="icon icon-sm" aria-hidden="true" focusable="false"><use href="#i-x"></use></svg></button>';
    toast.querySelector('.toast-message').textContent = message;
    stack.appendChild(toast);
    wireToast(toast);
  }

  // ── CLIPBOARD ───────────────────────────────────────────────────
  function fallbackCopyText(text) {
    return new Promise(function (resolve, reject) {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '0';
      area.style.left = '-9999px';
      document.body.appendChild(area);
      area.select();
      area.setSelectionRange(0, area.value.length);
      var copied = false;
      try {
        copied = document.execCommand('copy');
      } catch (error) {
        copied = false;
      }
      document.body.removeChild(area);
      if (copied) resolve();
      else reject(new Error(translate('clipboard-unavailable', 'Clipboard is not available.')));
    });
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(function () {
        return fallbackCopyText(text);
      });
    }
    return fallbackCopyText(text);
  }

  function copyEnvironment(button) {
    var url = button.getAttribute('data-copy-env');
    if (!url || button.getAttribute('aria-busy') === 'true') return;

    var label = button.querySelector('[data-copy-label]');
    var originalLabel = label ? label.textContent : '';
    button.setAttribute('aria-busy', 'true');
    button.disabled = true;
    if (label) label.textContent = translate('copying', 'Copying…');

    fetch(url, { credentials: 'same-origin', headers: { Accept: 'text/plain' } })
      .then(function (response) {
        var contentType = response.headers.get('content-type') || '';
        if (!response.ok || contentType.indexOf('text/plain') !== 0) {
          throw new Error(translate('copy-fetch-error', 'Could not fetch the .env file.'));
        }
        return response.text();
      })
      .then(function (text) {
        if (!text.trim()) {
          showToast(translate('copy-empty', 'This environment has no variables to copy.'), 'error');
          return;
        }
        return copyText(text).then(function () {
          showToast(translate('copy-copied', 'Variables copied to the clipboard. Paste them into your local .env file.'), 'success');
        });
      })
      .catch(function () {
        showToast(translate('copy-error', 'Could not copy the variables. Check your permissions and try again.'), 'error');
      })
      .finally(function () {
        button.removeAttribute('aria-busy');
        button.disabled = false;
        if (label) label.textContent = originalLabel;
      });
  }

  // ── LOADER ──────────────────────────────────────────────────────
  function ensureLoader() {
    if (document.getElementById('envuelto-loader')) return;
    var loader = document.createElement('div');
    loader.id = 'envuelto-loader';
    loader.className = 'loader';
    loader.setAttribute('aria-label', translate('loading', 'Loading'));
    loader.setAttribute('aria-hidden', 'true');
    document.body.appendChild(loader);
  }

  function setLoading(loading) {
    ensureLoader();
    var loader = document.getElementById('envuelto-loader');
    if (loading) {
      document.body.classList.add('is-loading');
      if (loader) loader.style.display = 'block';
    } else {
      document.body.classList.remove('is-loading');
      if (loader) loader.style.display = 'none';
    }
  }

  // ── ACTIVE NAVIGATION LINK ──────────────────────────────────────
  function setActiveNavLink() {
    var currentPath = window.location.pathname;
    var links = document.querySelectorAll('a[data-nav]');

    for (var i = 0; i < links.length; i += 1) {
      var link = links[i];
      var href = link.getAttribute('href');
      var isActive = false;

      if (href === currentPath) {
        isActive = true;
      } else if (href !== '/' && currentPath.startsWith(href + '/')) {
        isActive = true;
      }

      if (isActive) {
        link.classList.add('is-active');
      } else {
        link.classList.remove('is-active');
      }
    }
  }

  // ── CONFIRMACIÓN DE ACCIONES DESTRUCTIVAS ───────────────────────
  function setupConfirmDialogs() {
    var forms = document.querySelectorAll('form[data-confirm]');
    if (!forms.length) return;

    var confirmed = new WeakSet();
    var supportsDialog =
      typeof HTMLDialogElement !== 'undefined' && Boolean(HTMLDialogElement.prototype.showModal);

    if (!supportsDialog) {
      document.addEventListener('submit', function (event) {
        var form = event.target;
        if (!form.hasAttribute || !form.hasAttribute('data-confirm')) return;
        if (confirmed.has(form)) {
          confirmed.delete(form);
          return;
        }
        if (window.confirm(form.getAttribute('data-confirm'))) confirmed.add(form);
        else event.preventDefault();
      });
      return;
    }

    var dialog = document.createElement('dialog');
    dialog.className = 'confirm-dialog';
    dialog.setAttribute('aria-labelledby', 'confirm-dialog-title');
    dialog.setAttribute('aria-describedby', 'confirm-dialog-message');
    dialog.innerHTML =
      '<h2 id="confirm-dialog-title"></h2>' +
      '<p id="confirm-dialog-message"></p>' +
      '<div class="actions">' +
      '<button type="button" class="secondary" data-confirm-cancel></button>' +
      '<button type="button" class="danger" data-confirm-accept></button>' +
      '</div>';
    document.body.appendChild(dialog);

    var message = dialog.querySelector('#confirm-dialog-message');
    var cancel = dialog.querySelector('[data-confirm-cancel]');
    var accept = dialog.querySelector('[data-confirm-accept]');
    dialog.querySelector('#confirm-dialog-title').textContent = translate('confirm-title', 'Confirm action');
    cancel.textContent = translate('confirm-cancel', 'Cancel');
    accept.textContent = translate('confirm-accept', 'Confirm');

    var pending = null;

    document.addEventListener('submit', function (event) {
      var form = event.target;
      if (!form.hasAttribute || !form.hasAttribute('data-confirm')) return;
      if (confirmed.has(form)) {
        confirmed.delete(form);
        return;
      }
      event.preventDefault();
      pending = { form: form, submitter: event.submitter || null };
      message.textContent = form.getAttribute('data-confirm');
      dialog.showModal();
      cancel.focus();
    });

    cancel.addEventListener('click', function () {
      pending = null;
      dialog.close();
    });
    accept.addEventListener('click', function () {
      if (!pending) return;
      var target = pending;
      pending = null;
      confirmed.add(target.form);
      dialog.close();
      if (target.submitter) target.form.requestSubmit(target.submitter);
      else target.form.requestSubmit();
    });
    dialog.addEventListener('cancel', function () {
      pending = null;
    });
  }

  // ── SINCRONIZACIÓN DEL EDITOR DE VALORES DEL CATÁLOGO ───────────
  function setupCatalogValueSync() {
    var select = document.querySelector('[data-catalog-definition-select]');
    var textarea = document.querySelector('[data-catalog-value-input]');
    if (!select || !textarea) return;
    select.addEventListener('change', function () {
      // El valor mostrado pertenece a la variable seleccionada al renderizar:
      // al cambiar de variable se limpia para no guardar un valor ajeno.
      textarea.value = '';
      textarea.focus();
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    setLoading(false);

    var body = document.body;
    var navToggle = document.querySelector('[data-nav-open]');

    function setNav(open) {
      var wasOpen = body.classList.contains('nav-open');
      body.classList.toggle('nav-open', open);
      if (navToggle) navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open && !wasOpen) {
        var closeButton = document.querySelector('.sidebar [data-nav-close]');
        if (closeButton) closeButton.focus();
      } else if (!open && wasOpen && navToggle) {
        navToggle.focus();
      }
    }

    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape' || !body.classList.contains('nav-open')) return;
      setNav(false);
    });

    if (navToggle) {
      navToggle.addEventListener('click', function () {
        setNav(!body.classList.contains('nav-open'));
      });
    }

    var scrim = document.querySelector('.sidebar-scrim');
    if (scrim) {
      scrim.addEventListener('click', function () {
        setNav(false);
      });
    }

    var navCloseButtons = document.querySelectorAll('[data-nav-close]');
    for (var i = 0; i < navCloseButtons.length; i += 1) {
      navCloseButtons[i].addEventListener('click', function () {
        setNav(false);
      });
    }

    // Set active navigation link based on current URL
    setActiveNavLink();

    // Re-evaluate active link on navigation (popstate / back-forward)
    window.addEventListener('popstate', function () {
      setActiveNavLink();
    });

    setupConfirmDialogs();
    setupCatalogValueSync();

    var serverToasts = document.querySelectorAll('[data-toast]');
    for (var t = 0; t < serverToasts.length; t += 1) wireToast(serverToasts[t]);
  });
})();