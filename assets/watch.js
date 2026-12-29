/* Plays a short video in a pop-up, so people stay on the page they buy from (29 Dec 2026).
   Any button with data-watch="/assets/videos/x.mp4" opens it; data-title names it. */
(function () {
  var dlg, vid, x;
  function build() {
    var css = document.createElement('style');
    css.textContent =
      '.watch-dlg{border:0;padding:0;background:transparent;max-width:none;max-height:none;margin:auto;overflow:visible}' +
      '.watch-dlg::backdrop{background:rgba(5,10,18,.86)}' +
      '.watch-dlg video{display:block;height:min(86vh,calc(92vw*16/9));height:min(86dvh,calc(92vw*16/9));aspect-ratio:9/16;border-radius:16px;background:#0b1220}' +
      '.watch-dlg button{position:absolute;top:10px;right:10px;width:44px;height:44px;border:0;border-radius:50%;background:rgba(5,10,18,.72);color:#fff;font-size:22px;line-height:1;cursor:pointer;z-index:1}';
    document.head.appendChild(css);
    dlg = document.createElement('dialog');
    dlg.className = 'watch-dlg';
    dlg.innerHTML = '<button type="button" aria-label="Close video">\u2715</button><video controls playsinline preload="none"></video>';
    document.body.appendChild(dlg);
    vid = dlg.querySelector('video'); x = dlg.querySelector('button');
    x.onclick = function () { dlg.close(); };
    dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', function () { vid.pause(); });
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-watch]');
    if (!b) return;
    e.preventDefault();
    var src = b.getAttribute('data-watch'), title = b.getAttribute('data-title') || 'Video';
    if (!window.HTMLDialogElement) { location.href = src; return; }
    if (!dlg) build();
    if (vid.getAttribute('src') !== src) { vid.poster = src.replace(/\.mp4$/, '.jpg'); vid.src = src; }
    dlg.setAttribute('aria-label', title);
    dlg.showModal();
    vid.currentTime = 0;
    var p = vid.play(); if (p && p.catch) p.catch(function () {});
    if (typeof gtag === 'function') gtag('event', 'video_open', { video: src.split('/').pop(), page: location.pathname });
  });
})();
