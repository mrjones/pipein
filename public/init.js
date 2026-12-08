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

  // The tick flourish: clicking a not-yet-done task's tick box marks its
  // row "ticking" at once, so the CSS fills the circle and strikes the
  // title before the server answers. Delegated, so rows from HTMX swaps
  // need no rebinding; capture phase, so it runs first. Nothing waits on
  // it: the request (HTMX or plain form) goes out as before.
  document.addEventListener(
    "click",
    function (e) {
      const check = e.target instanceof Element && e.target.closest(".check");
      if (!check) return;
      const row = check.closest("li.task");
      if (!row || row.classList.contains("done")) return;
      row.classList.add("ticking");
    },
    true,
  );
  // If an HTMX tick fails, nothing replaces the row: take the flourish
  // back off so it doesn't look done.
  document.body.addEventListener("htmx:afterRequest", function (e) {
    if (e.detail.successful) return;
    document.querySelectorAll("li.task.ticking").forEach(function (row) {
      row.classList.remove("ticking");
    });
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
