(function () {
  function initSortable(root) {
    const els = (root || document).querySelectorAll(
      "[data-sortable]:not([data-sortable-init])",
    );
    els.forEach(function (el) {
      el.setAttribute("data-sortable-init", "1");
      const url = el.getAttribute("data-reorder-url");
      if (!url) return;
      Sortable.create(el, {
        handle: ".drag",
        animation: 150,
        ghostClass: "sortable-ghost",
        chosenClass: "sortable-chosen",
        onEnd: function () {
          const ids = Array.from(el.children)
            .map(function (li) {
              return li.getAttribute("data-id");
            })
            .filter(Boolean);
          if (ids.length === 0) return;
          const body = ids
            .map(function (id) {
              return "id=" + encodeURIComponent(id);
            })
            .join("&");
          fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: body,
          });
        },
      });
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    initSortable();
  });
  document.body.addEventListener("htmx:afterSettle", function (e) {
    initSortable(e.detail.target);
  });
})();
