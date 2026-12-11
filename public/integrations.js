(function () {
  'use strict';

  var select = document.getElementById('integration-type');
  var textarea = document.getElementById('integration-config');
  if (!select || !textarea) return;

  select.addEventListener('change', function () {
    var option = select.options[select.selectedIndex];
    if (option && option.getAttribute('data-example')) {
      textarea.value = option.getAttribute('data-example');
    }
  });
})();
