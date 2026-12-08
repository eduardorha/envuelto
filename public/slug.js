(function () {
  'use strict';

  function slugify(value) {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  var source = document.querySelector('[data-slug-source]');
  var target = document.querySelector('[data-slug-target]');
  if (!source || !target) return;

  var maxLength = parseInt(target.getAttribute('maxlength'), 10) || 80;
  var linked = !target.value;

  target.addEventListener('input', function () {
    linked = !target.value;
  });

  source.addEventListener('input', function () {
    if (!linked) return;
    var slug = slugify(source.value).slice(0, maxLength).replace(/-+$/, '');
    target.value = slug;
  });
})();
