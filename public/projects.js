(function () {
  var input = document.getElementById('project-filter');
  var grid = document.getElementById('project-grid');
  if (!input || !grid) return;

  var cards = Array.prototype.slice.call(grid.querySelectorAll('.project-card'));
  var count = document.getElementById('project-count');
  var empty = document.getElementById('project-empty');

  function translate(name, fallback) {
    var value = document.documentElement.getAttribute('data-i18n-' + name);
    return value || fallback;
  }

  function apply() {
    var needle = input.value.trim().toLowerCase();
    var visible = 0;

    cards.forEach(function (card) {
      var haystack = (card.getAttribute('data-search') || '').toLowerCase();
      var match = !needle || haystack.indexOf(needle) !== -1;
      card.style.display = match ? '' : 'none';
      if (match) visible += 1;
    });

    if (count) count.textContent = visible + ' ' + (visible === 1 ? translate('project-one', 'project') : translate('project-many', 'projects'));
    if (empty) empty.classList.toggle('is-hidden', visible !== 0);
  }

  input.addEventListener('input', apply);
  apply();
})();
