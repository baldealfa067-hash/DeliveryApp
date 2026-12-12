/* iTudoo — landing com história animada pelo scroll
 *
 * Sem bibliotecas: o movimento é CSS e JavaScript próprio (leve e testável).
 *  1. Abertura: carrossel de pratos (passa sozinho, com setas, pontos e deslize).
 *  2. Embalagem: cada prato ganha tampa e selo e entra na bolsa, que abre e fecha.
 *  3. Mapa isométrico: a rota é traçada, o estafeta segue-a e chega à porta.
 * As cenas 2 e 3 "avançam" com o scroll: o progresso (0 a 1) da secção decide
 * a posição de cada elemento, por isso funciona também a andar para trás.
 */
(() => {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Configuração (muda aqui)                                            */
  /* ------------------------------------------------------------------ */
  const CONFIG = Object.assign({
    // Para onde vão os botões "Instalar a app" / "Abrir o iTudoo" e o QR Code do computador.
    APP_URL: 'https://www.itudoo.com',
  }, window.ITUDOO_CONFIG || {});

  const QR_LIB = [
    'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js',
    'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js',
    'https://unpkg.com/qrcode-generator@1.4.4/qrcode.js',
  ];

  /* ------------------------------------------------------------------ */
  /* Utilitários                                                         */
  /* ------------------------------------------------------------------ */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const root = document.documentElement;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const seg = (p, a, b) => clamp((p - a) / (b - a));
  const eio = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const eout = (t) => 1 - Math.pow(1 - t, 3);
  const ein = (t) => t * t * t;
  const eback = (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
  const f1 = (n) => Math.round(n * 10) / 10;

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* modo privado */ } },
  };

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function loadScript(urls, timeoutMs = 15000) {
    return urls.reduce((chain, url) => chain.catch(() => new Promise((resolve, reject) => {
      const s = document.createElement('script');
      const timer = setTimeout(() => { s.remove(); reject(new Error('timeout ' + url)); }, timeoutMs);
      s.src = url; s.async = true;
      s.onload = () => { clearTimeout(timer); resolve(); };
      s.onerror = () => { clearTimeout(timer); s.remove(); reject(new Error('falhou ' + url)); };
      document.head.appendChild(s);
    })), Promise.reject(new Error('inicio')));
  }

  /* ------------------------------------------------------------------ */
  /* Idiomas                                                             */
  /* ------------------------------------------------------------------ */
  const I18N = window.ITUDOO_I18N || {};
  let lang = 'pt';
  const t = (k) => (I18N[lang] && I18N[lang][k]) || (I18N.pt && I18N.pt[k]) || '';
  let carousel = { refresh() {} };

  function detectLang() {
    const saved = store.get('itudoo-lang');
    if (saved && I18N[saved]) return saved;
    const nav = (navigator.language || 'pt').slice(0, 2).toLowerCase();
    return I18N[nav] ? nav : 'pt';
  }

  function applyLang(l) {
    if (!I18N[l]) return;
    lang = l;
    root.lang = l;
    $$('[data-i18n]').forEach((el) => { const v = t(el.dataset.i18n); if (v) el.textContent = v; });
    $$('[data-i18n-alt]').forEach((el) => { const v = t(el.dataset.i18nAlt); if (v) el.setAttribute('alt', v); });
    $$('[data-i18n-aria]').forEach((el) => { const v = t(el.dataset.i18nAria); if (v) el.setAttribute('aria-label', v); });
    document.title = t('docTitle');
    const meta = $('meta[name="description"]');
    if (meta) meta.setAttribute('content', t('docDesc'));
    $$('.lang button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === l)));
    carousel.refresh();
  }

  function initLang() {
    $$('.lang button').forEach((b) => b.addEventListener('click', () => {
      store.set('itudoo-lang', b.dataset.lang);
      applyLang(b.dataset.lang);
    }));
    applyLang(detectLang());
    const y = $('#year');
    if (y) y.textContent = new Date().getFullYear();
  }

  function initLinks() {
    const base = CONFIG.APP_URL.replace(/\/+$/, '');
    $$('[data-app-link]').forEach((a) => { a.href = base + (a.dataset.appPath || '/'); });
  }

  /* ------------------------------------------------------------------ */
  /* 1 · Carrossel de pratos                                             */
  /* ------------------------------------------------------------------ */
  function initCarousel() {
    const wrap = $('#carousel');
    if (!wrap) return { refresh() {} };
    const items = $$('.plate', wrap);
    const dots = $$('.dot', wrap);
    const nameEl = $('#plate-name');
    const n = items.length;
    let active = 0, timer = 0, inView = true;

    const posOf = (i) => { const d = (i - active + n) % n; return d === 0 ? 0 : d === 1 ? 1 : -1; };

    function paint(first) {
      items.forEach((el, i) => {
        const np = posOf(i), op = Number(el.dataset.pos);
        if (!first && Math.abs(np - op) === 2) {
          // o prato que dá a volta atrás da fila: desaparece, muda de lado e volta a aparecer
          el.classList.add('jump');
          void el.offsetWidth;
          el.dataset.pos = String(np);
          requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('jump')));
        } else {
          el.dataset.pos = String(np);
        }
        el.setAttribute('aria-hidden', np === 0 ? 'false' : 'true');
      });
      dots.forEach((d, i) => {
        d.setAttribute('aria-current', String(i === active));
        d.setAttribute('aria-label', t('dotLabel').replace('{n}', String(i + 1)));
      });
      if (nameEl) {
        nameEl.textContent = t('dishName' + (active + 1));
        if (!first) { nameEl.classList.remove('swap'); void nameEl.offsetWidth; nameEl.classList.add('swap'); }
      }
    }

    function go(delta) { active = (active + delta + n) % n; paint(false); restart(); }
    function goTo(i) { if (i !== active) { active = i; paint(false); restart(); } }
    function stop() { clearInterval(timer); timer = 0; }
    function restart() {
      stop();
      if (reduce || !inView || document.hidden) return;
      timer = setInterval(() => go(1), 3800);
    }

    $('.car-btn.prev', wrap).addEventListener('click', () => go(-1));
    $('.car-btn.next', wrap).addEventListener('click', () => go(1));
    dots.forEach((d, i) => d.addEventListener('click', () => goTo(i)));

    // deslize com o dedo (o scroll vertical continua a funcionar: touch-action: pan-y)
    let sx = null;
    wrap.addEventListener('pointerdown', (e) => { sx = e.target.closest('button') ? null : e.clientX; });
    wrap.addEventListener('pointerup', (e) => {
      if (sx === null) return;
      const dx = e.clientX - sx; sx = null;
      if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1);
    });
    wrap.addEventListener('pointercancel', () => { sx = null; });
    wrap.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') { go(-1); } else if (e.key === 'ArrowRight') { go(1); }
    });

    // para quando não se vê, ou quando o rato está em cima
    wrap.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') stop(); });
    wrap.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') restart(); });
    document.addEventListener('visibilitychange', restart);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((es) => { inView = es[0].isIntersecting; restart(); }, { threshold: 0.2 }).observe($('.hero'));
    }

    paint(true);
    restart();
    return { refresh() { paint(true); } };
  }

  /* ------------------------------------------------------------------ */
  /* Progresso de uma secção alta (0 = começou a fixar, 1 = vai soltar)  */
  /* ------------------------------------------------------------------ */
  function sceneProgress(el) {
    const r = el.getBoundingClientRect();
    const total = el.offsetHeight - window.innerHeight;
    if (total <= 0) return 1;
    return clamp(-r.top / total);
  }

  /* ------------------------------------------------------------------ */
  /* 2 · Embalagem e bolsa                                               */
  /* ------------------------------------------------------------------ */
  function initPack() {
    const svg = $('#pack-svg');
    if (!svg) return () => {};
    const bagBack = $('#bag-back'), bagFront = $('#bag-front');
    const lidBack = $('#lid-back'), lidFront = $('#lid-front'), check = $('#check');
    const pkgs = $$('.pkg', svg).map((g) => ({
      g, tray: $('.tray', g), plate: $('.pimg', g), lid: $('.lid', g), seal: $('.seal', g),
    }));

    // Tampa da bolsa: articulada na aresta de trás. θ = 0 fechada, ~105° aberta.
    const H0 = [102, 206], H1 = [362, 206], LEN = 54.4;
    function setLid(deg) {
      const a = (deg * Math.PI) / 180;
      const fx = LEN * Math.cos(a) * -0.5882;
      const fy = LEN * (Math.cos(a) * 0.8088 - Math.sin(a));
      const pts = `${H0[0]},${H0[1]} ${H1[0]},${H1[1]} ${f1(H1[0] + fx)},${f1(H1[1] + fy)} ${f1(H0[0] + fx)},${f1(H0[1] + fy)}`;
      // até ~39° vemos a face de fora (por cima das embalagens); depois, o interior (por trás delas)
      const outer = deg < 39.2;
      lidFront.setAttribute('visibility', outer ? 'visible' : 'hidden');
      lidBack.setAttribute('visibility', outer ? 'hidden' : 'visible');
      (outer ? lidFront : lidBack).setAttribute('points', pts);
    }

    const ROW_X = [92, 200, 308], ROW_Y = 58, ROW_S = 0.82;
    const PACK = { x: 200, y: 160, s: 1.25 };      // onde a embalagem é fechada
    const DROP = { x: 200, y: 215, s: 0.62 };      // por cima da abertura
    const INSIDE = { x: 200, y: 292, s: 0.58 };    // dentro da bolsa (escondido pela frente)
    const START = [0.05, 0.295, 0.54], LEN_K = 0.255;

    return function render(p) {
      setLid(105 * eio(seg(p, 0.08, 0.2)) - 105 * eio(seg(p, 0.8, 0.9)));

      pkgs.forEach((o, k) => {
        const u = clamp((p - START[k]) / LEN_K);
        let x, y, s;
        if (u <= 0.62) {
          const a = eio(seg(u, 0, 0.3));
          x = lerp(ROW_X[k], PACK.x, a); y = lerp(ROW_Y, PACK.y, a); s = lerp(ROW_S, PACK.s, a);
        } else if (u <= 0.86) {
          const c = eio(seg(u, 0.62, 0.86));
          x = lerp(PACK.x, DROP.x, c); y = lerp(PACK.y, DROP.y, c); s = lerp(PACK.s, DROP.s, c);
        } else {
          const d = ein(seg(u, 0.86, 1));
          x = lerp(DROP.x, INSIDE.x, d); y = lerp(DROP.y, INSIDE.y, d); s = lerp(DROP.s, INSIDE.s, d);
        }
        o.g.setAttribute('transform', `translate(${f1(x)} ${f1(y)}) scale(${s.toFixed(3)})`);

        const tr = eout(seg(u, 0.3, 0.46));                 // tabuleiro de cartão aparece
        o.tray.setAttribute('opacity', tr.toFixed(2));
        o.tray.setAttribute('transform', `scale(${lerp(0.72, 1, tr).toFixed(3)})`);
        o.plate.setAttribute('transform', `scale(${lerp(1, 0.86, tr).toFixed(3)})`);

        const ld = eback(seg(u, 0.44, 0.62));               // tampa transparente cai por cima
        o.lid.setAttribute('opacity', clamp(seg(u, 0.44, 0.52) * 1.4).toFixed(2));
        o.lid.setAttribute('transform', `translate(0 ${f1(lerp(-64, 0, ld))}) scale(${lerp(1.14, 1, ld).toFixed(3)})`);

        const sl = Math.max(0.001, eback(seg(u, 0.6, 0.72))); // selo iTudoo
        o.seal.setAttribute('transform', `translate(38 38) scale(${sl.toFixed(3)}) translate(-38 -38)`);
      });

      // a bolsa dá um salto quando fecha, e aparece o visto
      const dy = -9 * Math.sin(Math.PI * seg(p, 0.9, 0.98));
      const tf = `translate(0 ${f1(dy)})`;
      bagBack.setAttribute('transform', tf);
      bagFront.setAttribute('transform', tf);
      const cs = Math.max(0.001, eback(seg(p, 0.91, 0.98)));
      check.setAttribute('transform', `translate(340 214) scale(${cs.toFixed(3)})`);
    };
  }

  /* ------------------------------------------------------------------ */
  /* 3 · Mapa isométrico, rota e entrega                                 */
  /* ------------------------------------------------------------------ */
  function mulberry32(seed) {
    return () => {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }
  const C30 = 0.866, S30 = 0.5;
  const iso = (x, y, z = 0) => [(x - y) * C30, (x + y) * S30 - z];
  const pt = (x, y, z = 0) => { const p = iso(x, y, z); return f1(p[0]) + ',' + f1(p[1]); };
  function shade(hex, f) {
    const n = parseInt(hex.slice(1), 16);
    const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.min(255, Math.round(v * f)));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  }
  // prisma com as 3 faces visíveis (sul, este, topo); a luz vem de cima à esquerda
  function prism(x0, y0, x1, y1, h, top, z0 = 0) {
    const south = [pt(x0, y1, z0), pt(x1, y1, z0), pt(x1, y1, z0 + h), pt(x0, y1, z0 + h)].join(' ');
    const east = [pt(x1, y0, z0), pt(x1, y1, z0), pt(x1, y1, z0 + h), pt(x1, y0, z0 + h)].join(' ');
    const tp = [pt(x0, y0, z0 + h), pt(x1, y0, z0 + h), pt(x1, y1, z0 + h), pt(x0, y1, z0 + h)].join(' ');
    return `<polygon points="${south}" fill="${shade(top, 0.8)}"/><polygon points="${east}" fill="${shade(top, 0.58)}"/>` +
      `<polygon points="${tp}" fill="${top}" stroke="rgba(255,255,255,.07)" stroke-width=".6"/>`;
  }

  function roundedPath(pts, r) {
    let d = `M${f1(pts[0][0])} ${f1(pts[0][1])}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const [px, py] = pts[i - 1], [x, y] = pts[i], [nx, ny] = pts[i + 1];
      const l1 = Math.hypot(x - px, y - py), l2 = Math.hypot(nx - x, ny - y);
      const a = Math.min(r, l1 / 2), b = Math.min(r, l2 / 2);
      d += ` L${f1(x + ((px - x) / l1) * a)} ${f1(y + ((py - y) / l1) * a)} Q${f1(x)} ${f1(y)} ${f1(x + ((nx - x) / l2) * b)} ${f1(y + ((ny - y) / l2) * b)}`;
    }
    const last = pts[pts.length - 1];
    return d + ` L${f1(last[0])} ${f1(last[1])}`;
  }

  function buildCity() {
    const rnd = mulberry32(2026);
    const N = 6, CELL = 100, INSET = 16, LO = -44, HI = 644;
    const RESTAURANT = { cx: 1, cy: 4 }, HOUSE = { cx: 4, cy: 0 };
    const roofs = ['#37332f', '#323436', '#3c3733', '#2f2f31', '#41372c', '#363a3d'];
    let ground = '';

    // placa do chão com espessura
    ground += `<polygon points="${[pt(LO, HI, 0), pt(HI, HI, 0), pt(HI, HI, -16), pt(LO, HI, -16)].join(' ')}" fill="#0c0c0c"/>`;
    ground += `<polygon points="${[pt(HI, LO, 0), pt(HI, HI, 0), pt(HI, HI, -16), pt(HI, LO, -16)].join(' ')}" fill="#080808"/>`;
    ground += `<polygon points="${[pt(LO, LO), pt(HI, LO), pt(HI, HI), pt(LO, HI)].join(' ')}" fill="#181818"/>`;
    // ruas
    for (let i = 0; i <= N; i++) {
      const c = i * CELL;
      ground += `<polygon points="${[pt(LO, c - 15), pt(HI, c - 15), pt(HI, c + 15), pt(LO, c + 15)].join(' ')}" fill="#232323"/>`;
      ground += `<polygon points="${[pt(c - 15, LO), pt(c + 15, LO), pt(c + 15, HI), pt(c - 15, HI)].join(' ')}" fill="#232323"/>`;
    }
    for (let i = 0; i <= N; i++) {
      const c = i * CELL;
      ground += `<path d="M${pt(LO, c)} L${pt(HI, c)} M${pt(c, LO)} L${pt(c, HI)}" stroke="#3a3a3a" stroke-width="1.3" stroke-dasharray="7 9" fill="none"/>`;
    }

    // construções e árvores, ordenadas de trás para a frente
    const items = [];
    const near = (cx, cy) =>
      (Math.abs(cx - RESTAURANT.cx) <= 1 && Math.abs(cy - RESTAURANT.cy) <= 1) ||
      (Math.abs(cx - HOUSE.cx) <= 1 && Math.abs(cy - HOUSE.cy) <= 1);

    function windows(x0, y0, x1, y1, h) {
      if (h < 22) return '';
      let w = '';
      const nS = 1 + Math.floor(rnd() * 3), nE = Math.floor(rnd() * 2) + 1;
      for (let i = 0; i < nS; i++) {
        const xw = x0 + 6 + rnd() * (x1 - x0 - 18), zw = 6 + rnd() * (h - 16);
        w += `<polygon points="${[pt(xw, y1, zw), pt(xw + 7, y1, zw), pt(xw + 7, y1, zw + 6), pt(xw, y1, zw + 6)].join(' ')}" fill="#FFB35E" fill-opacity="${(0.35 + rnd() * 0.4).toFixed(2)}"/>`;
      }
      for (let i = 0; i < nE; i++) {
        const yw = y0 + 6 + rnd() * (y1 - y0 - 18), zw = 6 + rnd() * (h - 16);
        w += `<polygon points="${[pt(x1, yw, zw), pt(x1, yw + 7, zw), pt(x1, yw + 7, zw + 6), pt(x1, yw, zw + 6)].join(' ')}" fill="#FFB35E" fill-opacity="${(0.25 + rnd() * 0.3).toFixed(2)}"/>`;
      }
      return w;
    }

    for (let cy = 0; cy < N; cy++) {
      for (let cx = 0; cx < N; cx++) {
        const x0 = cx * CELL + INSET, x1 = (cx + 1) * CELL - INSET, y0 = cy * CELL + INSET, y1 = (cy + 1) * CELL - INSET;
        const key = (x0 + x1 + y0 + y1) / 2;
        if (cx === RESTAURANT.cx && cy === RESTAURANT.cy) {
          // o restaurante: bloco laranja com uma faixa de toldo
          let s = prism(x0 + 2, y0 + 6, x1 - 2, y1 - 2, 30, '#FF7A00');
          s += `<polygon points="${[pt(x0 + 2, y1 - 2, 22), pt(x1 - 2, y1 - 2, 22), pt(x1 - 2, y1 + 8, 15), pt(x0 + 2, y1 + 8, 15)].join(' ')}" fill="#fff" fill-opacity=".92"/>`;
          items.push({ key, svg: s });
          continue;
        }
        if (cx === HOUSE.cx && cy === HOUSE.cy) {
          // a casa do cliente: paredes claras, telhado laranja, porta virada à rua
          const hx0 = 428, hx1 = 472, hy0 = 24, hy1 = 76, h = 22;
          let s = prism(hx0, hy0, hx1, hy1, h, '#F3E9DB');
          s += `<polygon points="${[pt(444, hy1, 0), pt(456, hy1, 0), pt(456, hy1, 15), pt(444, hy1, 15)].join(' ')}" fill="#3a2a1c"/>`;
          const ap = pt(450, 50, h + 20);
          s += `<polygon points="${[pt(hx0 - 5, hy1 + 5, h), pt(hx1 + 5, hy1 + 5, h), ap].join(' ')}" fill="${shade('#FF7A00', 0.86)}"/>`;
          s += `<polygon points="${[pt(hx1 + 5, hy0 - 5, h), pt(hx1 + 5, hy1 + 5, h), ap].join(' ')}" fill="${shade('#FF7A00', 0.62)}"/>`;
          items.push({ key, svg: s });
          continue;
        }
        const roll = rnd();
        if (roll < 0.15 && !near(cx, cy)) {
          // jardim com árvores
          let s = prism(x0, y0, x1, y1, 1.5, '#1f3d2a');
          const trees = [];
          for (let i = 0; i < 4; i++) trees.push([x0 + 12 + rnd() * (x1 - x0 - 24), y0 + 12 + rnd() * (y1 - y0 - 24)]);
          trees.sort((a, b) => a[0] + a[1] - (b[0] + b[1]));
          trees.forEach(([tx, ty]) => {
            const r = 8 + rnd() * 4, c = iso(tx, ty, 13);
            const g = iso(tx, ty, 1.5);
            s += `<ellipse cx="${f1(g[0])}" cy="${f1(g[1])}" rx="${f1(r)}" ry="${f1(r / 2)}" fill="#000" fill-opacity=".35"/>`;
            s += `<circle cx="${f1(c[0])}" cy="${f1(c[1])}" r="${f1(r)}" fill="#2d7a46"/><circle cx="${f1(c[0] - r * 0.28)}" cy="${f1(c[1] - r * 0.3)}" r="${f1(r * 0.6)}" fill="#3a9a5a"/>`;
          });
          items.push({ key, svg: s });
          continue;
        }
        const cap = near(cx, cy) ? 14 : 999;
        const split = rnd() < 0.4;
        const tower = !near(cx, cy) && rnd() < 0.1;
        const mk = (ax0, ay0, ax1, ay1, kx) => {
          let h = Math.min(cap, tower ? 40 + rnd() * 18 : 10 + rnd() * 24);
          h = Math.max(h, 8);
          const top = roofs[Math.floor(rnd() * roofs.length)];
          items.push({ key: kx, svg: prism(ax0, ay0, ax1, ay1, h, top) + windows(ax0, ay0, ax1, ay1, h) });
        };
        if (split) {
          const mid = (x0 + x1) / 2;
          mk(x0, y0, mid - 3, y1, key - 20);
          mk(mid + 3, y0, x1, y1, key + 20);
        } else mk(x0, y0, x1, y1, key);
      }
    }
    items.sort((a, b) => a.key - b.key);
    return ground + items.map((i) => i.svg).join('');
  }

  // marcadores (alfinetes) com o ponto de origem na ponta
  const PIN = (glyph) => `<g class="bob"><path d="M0 0 C-4 -9 -16 -15 -16 -29 a16 16 0 1 1 32 0 C16 -15 4 -9 0 0Z" fill="#FF7A00" stroke="#000" stroke-opacity=".4" stroke-width="1.5"/><circle cy="-29" r="10.5" fill="#fff"/>${glyph}</g>`;
  const GLYPH_FOOD = '<path d="M-5.5 -35v6.5M-3 -35v6.5M-.5 -35v6.5M-5.5 -28.5q2.5 2.5 5 0M-3 -28v7.5M4 -35q4 3 0 9v5" fill="none" stroke="#FF7A00" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>';
  const GLYPH_HOME = '<path d="M-7 -28 L0 -35 L7 -28 V-22 H-7Z" fill="#FF7A00"/><rect x="-2" y="-27" width="4" height="5" fill="#fff"/>';
  const SCOOTER = '<g fill="none" stroke="#FF7A00" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="-8" cy="6" r="3.2"/><circle cx="8" cy="6" r="3.2"/><path d="M-8 6 H-2 L1 -1 H6 L8 6"/><path d="M6 -1 L5 -6.5 H8.5"/><path d="M-2.5 -3.5 L-4.5 1.5"/></g><circle cx="-2.5" cy="-6.5" r="2.6" fill="#FF7A00"/><rect x="-13" y="-4.5" width="7.5" height="6.5" rx="1.4" fill="#FF7A00"/>';

  function initMap() {
    const svg = $('#map-svg');
    const stage = $('#entrega .stage');
    if (!svg || !stage) return { render() {}, resize() {} };

    const S = [150, 500], A = [350, 500], B = [350, 300], C = [550, 300], D = [550, 100], E = [450, 100];
    const route = [S, A, B, C, D, E].map((q) => iso(q[0], q[1]));
    const d = roundedPath(route, 22);
    const startP = iso(S[0], S[1]), houseFocus = iso(450, 96, 6);
    const restPin = iso(150, 452, 32), housePin = iso(450, 50, 46);
    const parcelAt = iso(450, 88), ringAt = iso(450, 97), badgeAt = iso(450, 88, 46);
    // a caixa que fica à porta (as mesmas faces do prisma, em torno da origem)
    const parcel = prism(-7, -7, 7, 7, 12, '#FF7A00');

    svg.innerHTML =
      `<g id="m-world">${buildCity()}` +
      `<path d="${d}" fill="none" stroke="#000" stroke-opacity=".45" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path id="r-base" d="${d}" fill="none" stroke="#FF7A00" stroke-opacity=".5" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 10"/>` +
      `<path id="r-live" d="${d}" fill="none" stroke="#FF7A00" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<g transform="translate(${f1(restPin[0])} ${f1(restPin[1])})">${PIN(GLYPH_FOOD)}</g>` +
      `<g transform="translate(${f1(housePin[0])} ${f1(housePin[1])})">${PIN(GLYPH_HOME)}</g>` +
      `<g transform="translate(${f1(ringAt[0])} ${f1(ringAt[1])})"><g fill="none" stroke="#FF7A00" stroke-width="3">` +
        `<ellipse class="ring" rx="40" ry="20"/><ellipse class="ring" rx="40" ry="20"/><ellipse class="ring" rx="40" ry="20"/></g></g>` +
      `<g id="parcel" transform="translate(${f1(parcelAt[0])} ${f1(parcelAt[1])}) scale(0.001)">${parcel}</g>` +
      `<g id="m-check" transform="translate(${f1(badgeAt[0])} ${f1(badgeAt[1])}) scale(0.001)"><circle r="15" fill="#fff" stroke="#000" stroke-opacity=".2" stroke-width="2"/><path d="M-6 0.5 L-1.5 5 L7 -5" fill="none" stroke="#168A45" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></g>` +
      `<g id="courier"><ellipse cx="0" cy="0" rx="13" ry="6.5" fill="#000" fill-opacity=".45"/>` +
        `<g transform="translate(0 -26)"><circle class="pulse" r="21" fill="#FF7A00" fill-opacity=".35"/><circle r="18" fill="#fff" stroke="#FF7A00" stroke-width="2.5"/>${SCOOTER}</g></g>` +
      `</g>`;

    const live = $('#r-live', svg), courier = $('#courier', svg), parcelEl = $('#parcel', svg), checkEl = $('#m-check', svg);
    const len = live.getTotalLength();
    live.setAttribute('stroke-dasharray', `${len} ${len}`);
    let W = 400, H = 600;
    function resize() { const r = svg.getBoundingClientRect(); W = r.width || 400; H = r.height || 600; }

    return {
      resize,
      render(q) {
        const u = eio(seg(q, 0.04, 0.7));
        const done = q >= 0.74;
        stage.classList.toggle('is-done', done);
        live.setAttribute('stroke-dashoffset', f1(len * (1 - u)));
        const p = live.getPointAtLength(len * u);
        courier.setAttribute('transform', `translate(${f1(p.x)} ${f1(p.y)})`);

        // câmara: segue o estafeta; no fim aproxima-se da porta
        const portrait = W < 700;
        const k = portrait ? 1.35 : 1.8;
        const zoom = lerp(1, 0.86, seg(q, 0, 0.45)) * (1 + 0.5 * eio(seg(q, 0.7, 0.95)));
        const f = eio(seg(q, 0.7, 0.9));
        const cx = lerp(p.x, houseFocus[0], f), cy = lerp(p.y, houseFocus[1], f);
        const ww = W / k / zoom, wh = H / k / zoom;
        const fx = portrait ? 0.5 : 0.62, fy = portrait ? 0.64 : 0.52;
        svg.setAttribute('viewBox', `${f1(cx - ww * fx)} ${f1(cy - wh * fy)} ${f1(ww)} ${f1(wh)}`);

        const ps = 0.001 + eback(seg(q, 0.74, 0.82));
        parcelEl.setAttribute('transform', `translate(${f1(parcelAt[0])} ${f1(parcelAt[1])}) scale(${ps.toFixed(3)})`);
        const cs = 0.001 + Math.max(0, eback(seg(q, 0.8, 0.88)));
        checkEl.setAttribute('transform', `translate(${f1(badgeAt[0])} ${f1(badgeAt[1])}) scale(${cs.toFixed(3)})`);
        courier.setAttribute('opacity', done ? '0' : '1');
      },
    };
  }

  /* ------------------------------------------------------------------ */
  /* Revelação ao rolar, progresso e QR                                  */
  /* ------------------------------------------------------------------ */
  function initReveal() {
    const els = $$('.reveal');
    if (!('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('in')); return; }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        const el = en.target;
        const sibs = Array.from(el.parentElement.children).filter((c) => c.classList.contains('reveal'));
        el.style.transitionDelay = Math.min(sibs.indexOf(el), 6) * 70 + 'ms';
        el.classList.add('in');
        io.unobserve(el);
      });
    }, { threshold: 0.12 });
    els.forEach((e) => io.observe(e));
  }

  function initQR() {
    const box = $('#qr');
    if (!box || !window.matchMedia('(min-width: 900px) and (hover: hover)').matches) return;
    loadScript(QR_LIB).then(() => {
      const qr = window.qrcode(0, 'M');
      qr.addData(CONFIG.APP_URL.replace(/\/+$/, '') + '/landing');
      qr.make();
      $('#qr-art').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
      box.hidden = false;
    }).catch(() => { /* sem QR: o botão continua a funcionar */ });
  }

  /* ------------------------------------------------------------------ */
  /* Arranque                                                            */
  /* ------------------------------------------------------------------ */
  function boot() {
    root.classList.add('js');
    if (reduce) root.classList.add('static'); // sem cenas presas ao scroll: mostra o estado final

    initLinks();
    initLang();
    carousel = initCarousel();
    carousel.refresh();
    initReveal();
    initQR();

    const packRender = initPack();
    const map = initMap();
    const bar = $('#progress');
    const scenes = [
      { el: $('#embalar'), render: packRender, last: -1 },
      { el: $('#entrega'), render: map.render, last: -1 },
    ];

    let queued = false;
    function update() {
      queued = false;
      if (bar) {
        const h = root.scrollHeight - window.innerHeight;
        bar.style.transform = 'scaleX(' + (h > 0 ? clamp(window.scrollY / h) : 0) + ')';
      }
      scenes.forEach((s) => {
        if (!s.el) return;
        const p = reduce ? 1 : sceneProgress(s.el);
        if (Math.abs(p - s.last) > 0.0002) { s.last = p; s.render(p); }
      });
    }
    function schedule() { if (!queued) { queued = true; requestAnimationFrame(update); } }
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', () => { map.resize(); scenes.forEach((s) => { s.last = -1; }); schedule(); });
    map.resize();
    update();
    // segurança: depois de as fontes carregarem, as alturas podem mudar
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { map.resize(); scenes.forEach((s) => { s.last = -1; }); schedule(); });
    // segurança: se o observador falhar, nada fica escondido
    setTimeout(() => { if (!('IntersectionObserver' in window)) $$('.reveal').forEach((e) => e.classList.add('in')); }, 100);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
