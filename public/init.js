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

  function isEditableTarget(t) {
    if (!t) return false;
    const tag = t.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (t.isContentEditable) return true;
    return false;
  }

  document.addEventListener("keydown", function (e) {
    if (e.key !== "/") return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isEditableTarget(e.target)) return;
    const capture = document.querySelector("form.capture.global textarea");
    if (!capture) return;
    e.preventDefault();
    capture.focus();
  });

  document.addEventListener("DOMContentLoaded", function () {
    initSortable();
  });
  // Walk the whole document, not e.detail.target. With outerHTML swaps the
  // target reference points at the now-detached old element, so the new
  // Sortable container never gets bound. The :not([data-sortable-init])
  // filter handles deduping.
  document.body.addEventListener("htmx:afterSettle", function () {
    initSortable();
  });
})();
