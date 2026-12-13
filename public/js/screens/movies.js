// Movie Scenes: a shelf of scene files for each film.
import { h, icon, fmtTime } from '../core/dom.js';
import { api } from '../core/api.js';
import { ctx } from '../core/context.js';
import { focusFirst } from '../core/nav.js';
import { checkVideo, prettyCodec, channelsLabel, defaultAudio } from '../core/compat.js';
import { films } from '../core/films.js';

export function resLabel(v) {
  if (!v) return '';
  const w = v.width || 0, ht = v.height || 0;
  if (w >= 3800 || ht >= 2100) return '4K';
  if (w >= 2500) return '1440p';
  if (w >= 1900 || ht >= 1070) return '1080p';
  if (w >= 1270) return '720p';
  return `${ht}p`;
}

export function badges(item) {
  const p = item.probe || {};
  const out = [];
  if (p.video) out.push(h('span', { class: 'badge' }, resLabel(p.video)));
  if (p.video && p.video.hdr) out.push(h('span', { class: 'badge gold' }, p.video.hdr));
  const a = defaultAudio(p);
  if (a) out.push(h('span', { class: 'badge' }, `${prettyCodec(a.codec, a.profile)} ${channelsLabel(a)}`));
  const c = checkVideo(item);
  if (c.level !== 'ok') out.push(h('span', { class: `badge ${c.level}` }, icon('warn'), c.level === 'bad' ? 'Won’t play here' : 'Needs prep'));
  return out;
}

function topbar(title, ...right) {
  const app = ctx.app;
  return h('div', { class: 'topbar' },
    h('button', { class: 'btn btn-icon', onclick: () => app.router.back(), 'aria-label': 'Back' }, icon('back')),
    h('h1', {}, title), h('div', { class: 'spacer' }), ...right);
}

export function videoCard(item, onclick, auto = false) {
  return h('button', { class: 'card', onclick, 'data-autofocus': auto || null, 'data-key': `item:${item.id}` },
    h('div', { class: 'thumb' },
      h('img', { src: `${item.poster}?w=640`, alt: '', loading: 'lazy', onerror: (e) => { e.target.style.opacity = 0; } }),
      h('div', { class: 'badges' }, badges(item))),
    h('div', { class: 'body' },
      h('div', { class: 'title' }, item.title),
      h('div', { class: 'meta' }, [item.year, fmtTime(item.duration)].filter(Boolean).join(' · '))));
}

function sceneTile(item, autofocus) {
  const thumbTime = Math.min(20, Math.max(1.5, item.duration * 0.25));
  return h('button', {
    class: 'card scene',
    'data-autofocus': autofocus || null,
    'data-key': `scene:${item.id}`,
    onclick: () => ctx.app.router.go(`/play/${item.id}`),
  },
  h('div', { class: 'thumb' },
    h('img', { src: api.thumb(item.id, thumbTime, 640), alt: '', loading: 'lazy' }),
    item.star ? h('span', { class: 'star' }, icon('starFill')) : null,
    h('span', { class: 'badge time' }, fmtTime(item.duration))),
  h('div', { class: 'body' },
    h('div', { class: 'title' }, item.title),
    item.description ? h('div', { class: 'note' }, item.description) : null));
}

function shelf(g, { autofocus = false, observers }) {
  const first = g.scenes[0];
  const count = g.scenes.length;
  const row = h('div', { class: 'shelf-row' }, g.scenes.map((scene, i) => sceneTile(scene, autofocus && i === 0)));
  // Arrows for mouse users (remotes and arrow keys move tile to tile; touch swipes)
  const page = (dir) => row.scrollBy({ left: dir * row.clientWidth * 0.8, behavior: 'smooth' });
  const prev = h('button', { class: 'btn btn-icon shelf-nav', 'aria-label': 'Earlier scenes', onclick: () => page(-1) }, icon('back'));
  const next = h('button', { class: 'btn btn-icon shelf-nav', 'aria-label': 'Later scenes', onclick: () => page(1) }, icon('forward'));
  const update = () => {
    const max = row.scrollWidth - row.clientWidth;
    prev.hidden = next.hidden = max <= 4;
    prev.classList.toggle('end', row.scrollLeft <= 4);
    next.classList.toggle('end', row.scrollLeft >= max - 4);
  };
  row.addEventListener('scroll', update, { passive: true });
  const ro = new ResizeObserver(update);
  ro.observe(row);
  observers.push(ro);
  return h('section', { class: 'shelf' },
    h('div', { class: 'shelf-head' },
      h('div', { class: 'shelf-name' },
        h('h2', {}, g.title),
        h('div', { class: 'meta' }, [g.year, `${count} scene${count === 1 ? '' : 's'}`].filter(Boolean).join(' · '))),
      h('div', { class: 'badges' }, badges(first)),
      h('div', { class: 'spacer' }),
      h('div', { class: 'shelf-actions' },
        count > 1 ? h('button', { class: 'btn', onclick: () => ctx.app.router.go(`/play/${first.id}?scenes=all`),
          'data-key': `all:${first.id}` }, icon('play'), 'Play all scenes') : null,
        prev, next)),
    row);
}

export function movies(root) {
  const app = ctx.app;
  app.setMode('room');
  app.room.goTo('couch', 1.6);
  const vids = films(app.library.items);
  const observers = [];
  const el = h('div', { class: 'screen scrim' },
    topbar('Movie Scenes'),
    h('div', { class: 'scroll' },
      vids.length
        ? vids.map((v, i) => shelf(v, { autofocus: i === 0, observers }))
        : h('div', { class: 'empty' }, 'No scenes yet. Add a scene file to ', h('code', {}, 'media/movies'),
          ' and list it in ', h('code', {}, 'config/catalog.json'), '.')));
  root.appendChild(el);
  focusFirst(el);
  return { unmount: () => observers.forEach((o) => o.disconnect()) };
}
