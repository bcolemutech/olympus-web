(function () {
  'use strict';

  // A document's text on a card (planning/inventory.md RI4, §4.6; L-774 /
  // #1108): what "Read" shows of something the player carries, over the
  // page, free and by the page alone (the text came with their things).
  // Escape, Close or a click beside it shuts it.

  var Loom = window.Loom;
  var html = Loom.ui.html;

  var root = null;
  var back = null; // what had the focus before

  function close() {
    if (root) Loom.ui.render(null, root);
    if (back && back.isConnected) back.focus();
    back = null;
  }

  function onKey(event) {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    event.preventDefault();
    close();
  }

  function Card(props) {
    var item = props.item;
    return html`<div
      class="loom-reader-backdrop"
      onClick=${function (event) {
        if (event.target === event.currentTarget) close();
      }}
      onKeyDown=${onKey}
    >
      <div
        class="loom-reader"
        id="loom-reader"
        role="dialog"
        aria-modal="true"
        aria-labelledby="loom-reader-title"
      >
        <h2 class="loom-reader-title" id="loom-reader-title">${item.name}</h2>
        ${item.description && html`<p class="loom-reader-about">${item.description}</p>`}
        <div class="loom-reader-text" tabindex="0">${item.text}</div>
        <button class="app-btn loom-reader-close" type="button" onClick=${close}>Close</button>
      </div>
    </div>`;
  }

  /** Shows something's text: { name, description?, text }. */
  function open(item) {
    if (!root) {
      root = document.createElement('div');
      root.id = 'loom-reader-root';
      document.body.appendChild(root);
    }
    back = document.activeElement;
    Loom.ui.render(html`<${Card} item=${item} />`, root);
    root.querySelector('.loom-reader-close').focus();
  }

  Loom.reader = { open: open, close: close };
})();
