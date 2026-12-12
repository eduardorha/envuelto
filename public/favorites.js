(function () {
  'use strict';

  function getCsrfToken() {
    var meta = document.querySelector('meta[name="csrf-token"]');
    return meta ? meta.getAttribute('content') : '';
  }

  function translate(name, fallback) {
    var value = document.documentElement.getAttribute('data-i18n-' + name);
    return value || fallback;
  }

  async function toggleFavorite(button) {
    const type = button.getAttribute('data-type');
    const id = button.getAttribute('data-id');
    if (!type || !id) return;

    const isActive = button.classList.contains('is-active');
    const url = `/favorites/${type === 'project' ? 'projects' : 'workspaces'}/${id}`;

    try {
      const response = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-CSRF-Token': getCsrfToken(),
        },
      });
      const result = await response.json();

      if (response.ok && typeof result.favorited === 'boolean') {
        if (result.favorited) {
          button.classList.add('is-active');
          button.setAttribute('aria-label', translate('favorite-remove', 'Remove from favorites'));
        } else {
          button.classList.remove('is-active');
          button.setAttribute('aria-label', translate('favorite-add', 'Add to favorites'));
        }
      }
    } catch (error) {
      // silencioso: el usuario puede intentar de nuevo
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    document.addEventListener('click', function (event) {
      var button = event.target.closest ? event.target.closest('.favorite-btn') : null;
      if (!button) return;
      event.preventDefault();
      toggleFavorite(button);
    });
  });
})();
