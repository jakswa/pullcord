// Rail map camera + marker polling. Inlined into /rail/map by buildMapInlineJS.
(function () {
  'use strict';

  const wrap = document.getElementById('rail-map');
  const svg = document.getElementById('rail-map-svg');
  const trainLayer = document.getElementById('rail-map-trains');
  const freshness = document.getElementById('freshness');
  if (!wrap || !svg || !trainLayer) return;

  const POLL_MS = 15000;
  const LIVE_S = 20;
  const STALE_S = 30;
  const worldW = parseFloat(wrap.getAttribute('data-world-width')) || 1960;
  const worldH = parseFloat(wrap.getAttribute('data-world-height')) || 2300;
  const fitMinY = parseFloat(wrap.getAttribute('data-fit-min-y')) || 0;
  const fitMaxY = parseFloat(wrap.getAttribute('data-fit-max-y')) || worldH;
  const fitCenterX = parseFloat(wrap.getAttribute('data-fit-center-x')) || worldW / 2;

  const focusStation = wrap.getAttribute('data-focus-station') || null;
  const focusTrain = wrap.getAttribute('data-focus-train') || null;
  let autoFocus = !!(focusStation || focusTrain);
  const controls = document.getElementById('rail-map-controls');
  const hint = document.getElementById('rail-map-hint');
  const notice = document.getElementById('rail-map-notice');
  const noticeText = document.getElementById('rail-map-notice-text');
  const noticeDismiss = document.getElementById('rail-map-notice-x');

  const vb = { x: 0, y: 0, w: worldW, h: worldH };
  let interacted = false;
  let lastRequest = Date.now();
  let busy = false;
  let seq = 0;
  let interval = null;
  let dismissed = false;
  let focusSeen = !!focusTrain;

  function ageMs(value) {
    const n = parseInt(value, 10);
    return isNaN(n) || n < 0 ? 0 : n;
  }

  let dataTime = Date.now() - ageMs(wrap.getAttribute('data-age'));

  function tickFreshness() {
    if (!freshness) return;
    const age = Math.max(0, Math.floor((Date.now() - dataTime) / 1000));
    freshness.textContent = age < LIVE_S ? 'live' : age + 's';
    freshness.style.color = age > STALE_S ? 'var(--accent)' : '';
    document.body.classList.toggle('is-stale', age > STALE_S);
  }
  setInterval(tickFreshness, 1000);
  tickFreshness();

  function showNotice(msg) {
    if (!notice || !noticeText) return;
    noticeText.textContent = msg;
    notice.hidden = false;
    dismissed = false;
  }
  if (noticeDismiss) {
    noticeDismiss.addEventListener('click', function () {
      if (notice) notice.hidden = true;
      dismissed = true;
    });
  }
  function hideHint() {
    if (hint) hint.classList.add('is-hidden');
  }

  function box() {
    return svg.getBoundingClientRect();
  }
  function apply() {
    svg.setAttribute('viewBox', vb.x.toFixed(2) + ' ' + vb.y.toFixed(2) + ' ' + vb.w.toFixed(2) + ' ' + vb.h.toFixed(2));
  }
  function clamp() {
    if (vb.w >= worldW) vb.x = (worldW - vb.w) / 2;
    else vb.x = Math.max(0, Math.min(worldW - vb.w, vb.x));
    if (vb.h >= worldH) vb.y = (worldH - vb.h) / 2;
    else vb.y = Math.max(0, Math.min(worldH - vb.h, vb.y));
  }
  function fitInfo() {
    const r = box();
    const cw = r.width || 360;
    const ch = r.height || 640;
    const fitH = fitMaxY - fitMinY;
    let scale = ch / fitH;
    if (!(scale > 0)) scale = 0.3;
    return { cw: cw, ch: ch, fitH: fitH, fitW: cw / scale };
  }
  // Initial load only: fit North Springs → Airport vertically (E/W overflows).
  function fitInitial() {
    const q = fitInfo();
    vb.h = q.fitH;
    vb.w = q.fitW;
    vb.x = fitCenterX - vb.w / 2;
    vb.y = fitMinY;
    clamp();
    apply();
  }
  function contentBounds() {
    const els = svg.querySelectorAll('.rail-map-lines,.rail-map-stations');
    let bounds = null;
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      if (!el.getBBox) continue;
      try {
        const r = el.getBBox();
        if (!r.width || !r.height) continue;
        if (!bounds) {
          bounds = { x: r.x, y: r.y, width: r.width, height: r.height };
        } else {
          const x2 = Math.max(bounds.x + bounds.width, r.x + r.width);
          const y2 = Math.max(bounds.y + bounds.height, r.y + r.height);
          bounds.x = Math.min(bounds.x, r.x);
          bounds.y = Math.min(bounds.y, r.y);
          bounds.width = x2 - bounds.x;
          bounds.height = y2 - bounds.y;
        }
      } catch (err) {}
    }
    return bounds || { x: 0, y: 0, width: worldW, height: worldH };
  }
  // Fit control / keyboard 0: zoom out until the entire network fits.
  function fitAll() {
    const b = contentBounds();
    const pad = 24;
    const bx = b.x - pad;
    const by = b.y - pad;
    const bw = b.width + pad * 2;
    const bh = b.height + pad * 2;
    const r = box();
    const cw = r.width || 360;
    const ch = r.height || 640;
    let scale = Math.min(cw / bw, ch / bh);
    if (!(scale > 0)) scale = 0.3;
    vb.w = cw / scale;
    vb.h = ch / scale;
    vb.x = bx + bw / 2 - vb.w / 2;
    vb.y = by + bh / 2 - vb.h / 2;
    clamp();
    apply();
  }
  function zoomAt(cx, cy, factor) {
    const r = box();
    if (!r.width || !r.height) return;
    const px = (cx - r.left) / r.width;
    const py = (cy - r.top) / r.height;
    const maxW = worldW + 80;
    const nw = Math.max(180, Math.min(maxW, vb.w / Math.max(0.2, Math.min(5, factor))));
    const nh = vb.h * (nw / vb.w);
    vb.x += (vb.w - nw) * px;
    vb.y += (vb.h - nh) * py;
    vb.w = nw;
    vb.h = nh;
    clamp();
    apply();
  }
  function zoomCenter(factor) {
    const r = box();
    zoomAt(r.left + r.width / 2, r.top + r.height / 2, factor);
  }
  function panByPixels(dx, dy) {
    const r = box();
    if (!r.width || !r.height) return;
    vb.x -= dx * vb.w / r.width;
    vb.y -= dy * vb.h / r.height;
    clamp();
    apply();
  }
  function userActed() {
    interacted = true;
    hideHint();
  }

  function escSel(value) {
    return String(value).replace(/(["\\])/g, '\\$1');
  }
  function focusCamera() {
    let el = null;
    if (focusStation) el = svg.querySelector('[data-station="' + escSel(focusStation) + '"]');
    else if (focusTrain) el = trainLayer.querySelector('[data-train-id="' + escSel(focusTrain) + '"]');
    if (!el) return false;
    const x = parseFloat(el.getAttribute('data-x'));
    const y = parseFloat(el.getAttribute('data-y'));
    if (isNaN(x) || isNaN(y)) return false;
    const q = fitInfo();
    const cap = focusTrain ? 520 : 600;
    const zw = Math.max(260, Math.min(cap, q.fitW / (focusTrain ? 1.5 : 1.35)));
    vb.w = zw;
    vb.h = zw * (q.ch / q.cw);
    vb.x = x - vb.w / 2;
    vb.y = y - vb.h / 2;
    clamp();
    apply();
    return true;
  }

  fitInitial();
  if (autoFocus) focusCamera();

  // Pointer pan + pinch
  const pointers = new Map();
  let dragging = false;
  let moved = false;
  let lastX = 0;
  let lastY = 0;
  let pinchDist = 0;
  let pinchMidX = 0;
  let pinchMidY = 0;
  let suppressUntil = 0;

  function pointList() {
    return Array.from(pointers.values());
  }
  function pinchInfo() {
    const p = pointList();
    return {
      d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y),
      mx: (p[0].x + p[1].x) / 2,
      my: (p[0].y + p[1].y) / 2,
    };
  }
  svg.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      dragging = true;
      moved = false;
      lastX = e.clientX;
      lastY = e.clientY;
      suppressUntil = 0;
    } else if (pointers.size === 2) {
      const q = pinchInfo();
      pinchDist = q.d;
      pinchMidX = q.mx;
      pinchMidY = q.my;
      moved = true;
    }
  });
  svg.addEventListener('pointermove', function (e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const q = pinchInfo();
      if (pinchDist > 0) zoomAt(q.mx, q.my, q.d / Math.max(1, pinchDist));
      panByPixels(q.mx - pinchMidX, q.my - pinchMidY);
      pinchDist = q.d;
      pinchMidX = q.mx;
      pinchMidY = q.my;
      moved = true;
      suppressUntil = Date.now() + 150;
      userActed();
      try { svg.setPointerCapture(e.pointerId); } catch (err) {}
    } else if (dragging && pointers.size === 1) {
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      if (!moved && Math.hypot(dx, dy) > 6) {
        moved = true;
        suppressUntil = Date.now() + 150;
        userActed();
        try { svg.setPointerCapture(e.pointerId); } catch (err) {}
      }
      if (moved) {
        panByPixels(dx, dy);
        suppressUntil = Date.now() + 150;
      }
      lastX = e.clientX;
      lastY = e.clientY;
    }
  });
  function endPointer(e) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchDist = 0;
    if (pointers.size === 0) dragging = false;
    else if (pointers.size === 1) {
      const p = pointList()[0];
      lastX = p.x;
      lastY = p.y;
      moved = true;
    }
  }
  svg.addEventListener('pointerup', endPointer);
  svg.addEventListener('pointercancel', endPointer);
  svg.addEventListener('click', function (e) {
    if (Date.now() < suppressUntil) {
      e.preventDefault();
      e.stopPropagation();
      suppressUntil = 0;
    }
  }, true);
  svg.addEventListener('dragstart', function (e) {
    e.preventDefault();
  });

  svg.addEventListener('wheel', function (e) {
    e.preventDefault();
    hideHint();
    interacted = true;
    const factor = Math.exp(-e.deltaY * 0.0015);
    zoomAt(e.clientX, e.clientY, Math.max(0.5, Math.min(2, factor)));
  }, { passive: false });

  // Controls + keyboard
  if (controls) {
    controls.hidden = false;
    controls.addEventListener('click', function (e) {
      const btn = e.target && e.target.closest ? e.target.closest('button[data-map-action]') : null;
      if (!btn) return;
      const action = btn.getAttribute('data-map-action');
      const r = box();
      if (action === 'zoom-in') zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.35);
      else if (action === 'zoom-out') zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1 / 1.35);
      userActed();
    });
  }
  svg.addEventListener('keydown', function (e) {
    if (e.target !== svg) return;
    const r = box();
    const cw = r.width || 360;
    const ch = r.height || 640;
    const u = 60 / cw;
    const v = 60 / ch;
    let handled = true;
    if (e.key === 'ArrowLeft') vb.x -= vb.w * u;
    else if (e.key === 'ArrowRight') vb.x += vb.w * u;
    else if (e.key === 'ArrowUp') vb.y -= vb.h * v;
    else if (e.key === 'ArrowDown') vb.y += vb.h * v;
    else if (e.key === '+' || e.key === '=') zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.3);
    else if (e.key === '-' || e.key === '_') zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1 / 1.3);
    else if (e.key === '0') {
      interacted = false;
      autoFocus = false;
      fitAll();
    } else handled = false;
    if (!handled) return;
    e.preventDefault();
    userActed();
    clamp();
    apply();
  });

  window.addEventListener('resize', function () {
    const r = box();
    if (!r.width || !r.height) return;
    if (!interacted) {
      fitInitial();
      if (autoFocus) focusCamera();
      return;
    }
    const cx = vb.x + vb.w / 2;
    const cy = vb.y + vb.h / 2;
    vb.h = vb.w * (r.height / r.width);
    vb.x = cx - vb.w / 2;
    vb.y = cy - vb.h / 2;
    clamp();
    apply();
  });

  // Marker polling (>=15s apart) + freshness
  function pollUrl() {
    let url = window.location.pathname + '?partial=1';
    if (focusTrain) url += '&focusTrain=' + encodeURIComponent(focusTrain);
    return url;
  }
  function poll() {
    if (busy || document.hidden) return;
    if (Date.now() - lastRequest < POLL_MS) return;
    busy = true;
    lastRequest = Date.now();
    const my = ++seq;
    fetch(pollUrl(), { cache: 'no-store', signal: AbortSignal.timeout(8000) })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const age = r.headers.get('X-Data-Age');
        return r.text().then(function (html) {
          return { html: html, age: age };
        });
      })
      .then(function (x) {
        if (my !== seq) return;
        busy = false;
        trainLayer.innerHTML = x.html;
        if (x.age !== null) {
          dataTime = Date.now() - ageMs(x.age);
          tickFreshness();
        }
        if (focusTrain) {
          const marker = trainLayer.querySelector('[data-train-id="' + escSel(focusTrain) + '"]');
          if (!marker) {
            if (focusSeen && !dismissed) showNotice("train " + focusTrain + " isn't on the map right now");
            focusSeen = false;
          } else {
            focusSeen = true;
          }
        }
      })
      .catch(function () {
        if (my !== seq) return;
        busy = false;
      });
  }
  function start() {
    if (!interval) interval = setInterval(poll, POLL_MS);
  }
  function stop() {
    if (interval) {
      clearInterval(interval);
      interval = null;
    }
  }
  function resume() {
    if (document.hidden) return;
    poll();
    start();
  }
  document.addEventListener('visibilitychange', function () {
    document.hidden ? stop() : resume();
  });
  window.addEventListener('pageshow', function (e) {
    if (e.persisted) resume();
  });
  window.addEventListener('focus', resume);
  start();
})();
