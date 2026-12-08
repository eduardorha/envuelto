(function () {
  var form = document.getElementById('bulk-form');
  if (!form) return;

  var selectAll = document.getElementById('select-all');
  var submit = document.getElementById('bulk-submit');
  var bar = document.getElementById('selection-bar');
  var countBadge = document.getElementById('selection-count');
  var countBar = document.getElementById('selection-count-bar');

  function boxes() {
    return Array.prototype.slice.call(form.elements).filter(function (element) {
      return element.name === 'variableIds';
    });
  }

  function refresh() {
    var all = boxes();
    var selected = all.filter(function (box) { return box.checked; });
    var count = selected.length;

    if (countBadge) countBadge.textContent = String(count);
    if (countBar) countBar.textContent = String(count);
    if (bar) bar.classList.toggle('is-visible', count > 0);
    if (submit) submit.disabled = count === 0;

    all.forEach(function (box) {
      var row = box.closest('tr');
      if (row) row.classList.toggle('is-selected', box.checked);
    });

    if (selectAll) {
      selectAll.checked = all.length > 0 && count === all.length;
      selectAll.indeterminate = count > 0 && count < all.length;
    }
  }

  if (selectAll) {
    selectAll.addEventListener('change', function () {
      boxes().forEach(function (box) { box.checked = selectAll.checked; });
      refresh();
    });
  }

  boxes().forEach(function (box) { box.addEventListener('change', refresh); });

  var clear = document.getElementById('clear-selection');
  if (clear) {
    clear.addEventListener('click', function () {
      boxes().forEach(function (box) { box.checked = false; });
      refresh();
    });
  }

  var go = document.getElementById('go-bulk');
  if (go) {
    go.addEventListener('click', function () {
      var panel = document.getElementById('bulk-panel');
      if (!panel) return;
      if (panel.tagName === 'DETAILS') panel.open = true;
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      var firstOperation = panel.querySelector('input[name="operation"]');
      if (firstOperation) firstOperation.focus({ preventScroll: true });
    });
  }

  refresh();
})();
