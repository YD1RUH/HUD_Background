'use strict';
// News side panel. The host forwards desktop clicks and wheel turns, because the wallpaper itself never gets mouse input.
const Panel = (() => {
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const root = make('div'), head = make('div', 'head'), box = make('div'), close = make('div', 'close', '✕'), view = make('div', 'view'), body = make('div', 'body'), bar = make('div', 'bar');
  root.id = 'news'; box.append(make('b', '', 'GOOGLE NEWS'), make('small', '', 'グーグルニュース // LIVE FEED'));
  head.append(box, close); view.append(body, bar); root.append(head, view); document.body.append(root);
  let open = false, p = 0, goal = 0, pos = 0, current = null, main = null, rel = null, lastOpen = 0;

  function picture(url, label) {
    const e = make('div', 'pic', label);
    if (/^https:/.test(url || '')) {
      const i = make('img'); i.referrerPolicy = 'no-referrer';
      i.onload = () => e.classList.add('on'); i.onerror = () => i.remove(); i.src = url; e.append(i);
    }
    return e;
  }
  function tagline(h) { const e = make('div', 'tag'); e.append(make('i', '', h.source), make('span', '', age(h))); return e; }
  function loading(text) { const e = make('div', 'load', '> ' + text); for (const w of [100, 82, 93, 60]) { const d = make('div'); d.style.width = w + '%'; e.append(d); } return e; }
  const enter = (e, i) => { e.classList.add('in'); e.style.animationDelay = Math.min(i, 9) * 70 + 'ms'; return e; };

  function show(h) {
    current = h; goal = pos = 0; open = true;
    main = make('div'); rel = make('div');
    main.append(enter(tagline(h), 2), enter(make('h1', '', h.title), 3), loading('RECEIVING ARTICLE'));
    rel.append(make('div', 'sec', 'RELATED // 関連ニュース'), loading('SEARCHING GOOGLE NEWS'));
    body.replaceChildren(main, rel);
    log('news:' + JSON.stringify({ link: h.link || '', title: h.title }));
  }
  const mine = m => open && current && m.id === (current.link || '') + current.title;
  function article(m) {
    if (!mine(m)) return;
    main.querySelector('.load').remove();
    main.prepend(enter(picture(m.image, current.source), 0));
    let n = 1; if (m.desc) main.append(enter(make('p', 'lead', m.desc), n++));
    for (const s of m.paras) main.append(enter(make('p', '', s), n++));
    if (current.link) { const b = make('div', 'open', 'OPEN FULL STORY ▸'); b.dataset.link = current.link; main.append(enter(b, n)); }
  }
  function related(m) {
    if (!mine(m)) return;
    rel.querySelector('.load').remove();
    if (!m.items.length) rel.append(make('p', '', 'NO RELATED NEWS FOUND'));
    m.items.forEach((h, i) => {
      const e = make('div', 'card'), txt = make('div'); e.dataset.link = h.link;
      txt.append(tagline(h), make('h2', '', h.title)); e.append(picture(h.image, h.source), txt); rel.append(enter(e, i));
    });
  }
  return {
    show, article, related,
    hide(now) { open = false; if (now) p = 0; },
    // Same headline again closes the panel.
    toggle(h) { open && current && current.title === h.title ? this.hide() : show(h); },
    click(x, y) { // CSS pixels; true when the panel took the click
      const e = p > 0 && document.elementFromPoint(x, y); if (!e || !root.contains(e)) return false;
      if (e === close) { open = false; return true; }
      const l = e.closest('[data-link]');
      if (l && performance.now() - lastOpen > 700) { // ignores the second half of a double click
        lastOpen = performance.now(); l.classList.remove('in', 'hit'); void l.offsetWidth; l.classList.add('hit'); log('open:' + l.dataset.link);
      }
      return true;
    },
    wheel(x, d) { if (open && x >= innerWidth * .75) goal -= d * .9; },
    layout(u, top, bottom) { const s = root.style; s.setProperty('--u', u + 'px'); s.setProperty('--top', top + 'px'); s.setProperty('--bottom', bottom + 'px'); },
    // Advances the animation and returns the share of the screen width left for the HUD.
    step(dt) {
      p = Math.max(0, Math.min(1, p + (open ? dt : -dt) / .75));
      const k = p < .5 ? 4 * p * p * p : 1 - Math.pow(2 - 2 * p, 3) / 2;
      root.style.visibility = p > 0 ? 'visible' : 'hidden';
      root.style.transform = `translateX(${(1 - k) * 100}%)`;
      if (p > 0) {
        const vh = view.clientHeight, max = Math.max(0, body.offsetHeight - vh);
        goal = Math.max(0, Math.min(max, goal)); pos += (goal - pos) * (1 - Math.exp(-dt * 14));
        body.style.transform = `translateY(${-pos}px)`;
        const h = max ? Math.max(30, vh * vh / (vh + max)) : 0; bar.style.height = h + 'px'; bar.style.transform = `translateY(${max ? pos / max * (vh - h) : 0}px)`;
      }
      return 1 - k * .25;
    }
  };
})();
