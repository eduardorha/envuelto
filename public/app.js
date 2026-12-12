(function () {
  'use strict';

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

  document.addEventListener('DOMContentLoaded', function () {
    setLoading(false);

    var body = document.body;
    var navToggle = document.querySelector('[data-nav-open]');

    function setNav(open) {
      body.classList.toggle('nav-open', open);
      if (navToggle) navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    document.addEventListener('click', function (event) {
      var opener = event.target.closest ? event.target.closest('[data-nav-open]') : null;
      if (opener) {
        event.preventDefault();
        setNav(!body.classList.contains('nav-open'));
        return;
      }
      var closer = event.target.closest ? event.target.closest('[data-nav-close]') : null;
      if (closer) {
        event.preventDefault();
        setNav(false);
      }
    });

    document.addEventListener('click', function (event) {
      var link = event.target.closest ? event.target.closest('a[href]') : null;
      if (!link) return;
      var href = link.getAttribute('href') || '';
      if (href.indexOf('#') === 0 || href.indexOf('mailto:') === 0 || href.indexOf('tel:') === 0) return;
      if (link.target === '_blank' || link.hasAttribute('download')) return;
      try {
        var url = new URL(href, window.location.origin);
        if (url.origin !== window.location.origin) return;
      } catch (error) {
        return;
      }
      setLoading(true);
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && body.classList.contains('nav-open')) setNav(false);
    });

    var navLinks = document.querySelectorAll('.nav-link[data-nav]');
    var path = window.location.pathname;
    var section = /^\/dashboard/.test(path) ? 'dashboard'
      : /^\/workspaces/.test(path) ? 'workspaces'
      : /^\/projects/.test(path) ? 'projects'
      : /^\/variables/.test(path) ? 'catalog'
        : /^\/reports/.test(path) ? 'reports'
          : /^\/admin\/backups/.test(path) ? 'backups'
            : /^\/admin\/sso/.test(path) ? 'sso'
            : /^\/admin\/keys/.test(path) ? 'keys'
            : /^\/admin\/audit/.test(path) ? 'audit'
            : /^\/admin/.test(path) ? 'integrations'
              : '';

    for (var i = 0; i < navLinks.length; i += 1) {
      if (navLinks[i].getAttribute('data-nav') === section) {
        navLinks[i].classList.add('is-active');
        navLinks[i].setAttribute('aria-current', 'page');
      }
    }

    var profileLink = document.querySelector('[data-profile-nav]');
    if (profileLink && /^\/profile/.test(path)) {
      profileLink.classList.add('is-active');
      profileLink.setAttribute('aria-current', 'page');
    }

    var toasts = document.querySelectorAll('[data-toast]');
    for (var t = 0; t < toasts.length; t += 1) wireToast(toasts[t]);

    document.addEventListener('click', function (event) {
      var copyButton = event.target.closest ? event.target.closest('[data-copy-env]') : null;
      if (!copyButton) return;
      event.preventDefault();
      copyEnvironment(copyButton);
    });

    document.addEventListener('submit', function (event) {
      var form = event.target;
      if (!form || form.tagName !== 'FORM') return;
      var message = form.getAttribute('data-confirm');
      if (message && !window.confirm(message)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      setLoading(true);
      var submitBtn = form.querySelector('button[type="submit"], input[type="submit"]');
      if (submitBtn) submitBtn.classList.add('btn-loading');
    }, true);

    document.addEventListener('click', function (event) {
      var openMenus = document.querySelectorAll('details.menu[open], details.tag-menu[open]');
      for (var m = 0; m < openMenus.length; m += 1) {
        if (!openMenus[m].contains(event.target)) openMenus[m].removeAttribute('open');
      }
    });

    window.addEventListener('resize', function () {
      if (window.innerWidth > 1024 && body.classList.contains('nav-open')) setNav(false);
    });

    window.addEventListener('pageshow', function () {
      setLoading(false);
    });
  });
})();
