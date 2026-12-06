// Cinema Demos: the Dolby, DTS and THX trailers that play before the film in a cinema. One section per folder
// (media/trailers/Dolby/Spheres.mp4 goes under Dolby); Play all runs them back to back, like a pre-show reel.
// Older SD trailers live in a Classics folder inside their brand's (trailers/Dolby/Classics/Canyon.mp4): they show in
// that brand's section, after the curated ones, only with "Classics (SD)" ticked in the top bar. Play all plays what
// the page shows.
import { h, icon, fmtTime } from '../core/dom.js';
import { ctx } from '../core/context.js';
import { focusFirst } from '../core/nav.js';
import { badges } from './movies.js';

const BRAND_ORDER = ['dolby', 'dts', 'imax', 'thx']; // other folders follow alphabetically, loose files last
const isTrailer = (v) => v.category === 'trailers' && v.kind === 'video';
const isClassic = (v) => v.file.split('/').slice(0, -1).some((d) => d.toLowerCase() === 'classics');
// unticked whenever the app loads; kept for the visit, so coming back from a classic doesn't hide it
let classicsOn = false;
const shown = (v) => classicsOn || !isClassic(v);

/** The trailers the page shows, grouped by their top folder, in page order: [{ name, items }] ('' = loose files). */
export function trailerGroups(items) {
  const groups = new Map();
  for (const v of items) {
    if (!isTrailer(v) || !shown(v)) continue;
    const name = v.file.includes('/') ? v.file.slice(0, v.file.indexOf('/')) : '';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(v);
  }
  const rank = (name) => (name ? BRAND_ORDER.indexOf(name.toLowerCase()) + 1 || BRAND_ORDER.length + 1 : Infinity);
  // within a brand, the curated trailers first, then its classics; by name (without the extension, so Tex comes before Tex 2)
  const stem = (v) => v.file.replace(/\.[^./]+$/, '');
  const order = (a, b) => isClassic(a) - isClassic(b) || (stem(a) < stem(b) ? -1 : stem(a) > stem(b) ? 1 : 0);
  return [...groups].map(([name, list]) => ({ name, items: list.sort(order) }))
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
}

/** The trailers the page shows, in page order: what Play all plays. */
export const trailerReel = (items) => trailerGroups(items).flatMap((g) => g.items);

function trailerCard(item, autofocus) {
  const app = ctx.app;
  return h('button', { class: 'card trailer', onclick: () => app.router.go(`/play/${item.id}?t=0`), 'data-autofocus': autofocus || null, 'data-key': `item:${item.id}` },
    h('div', { class: 'thumb' },
      h('img', { src: item.poster, alt: '', loading: 'lazy', onerror: (e) => { e.target.style.opacity = 0; } }),
      h('div', { class: 'badges' }, badges(item)),
      h('span', { class: 'badge time' }, fmtTime(item.duration))),
    h('div', { class: 'body' },
      h('div', { class: 'title' }, item.title),
      item.description ? h('div', { class: 'line' }, item.description) : null));
}

export function trailers(root) {
  const app = ctx.app;
  app.setMode('room');
  app.room.goTo('couch', 1.6);
  const classics = app.library.items.filter((v) => isTrailer(v) && isClassic(v)).length;
  const section = (g, gi) => [
    g.name ? h('div', { class: 'section-title' }, g.name) : null,
    h('div', { class: 'trailer-grid' }, g.items.map((v, i) => trailerCard(v, gi === 0 && i === 0))),
  ];
  const el = h('div', { class: 'screen scrim' });
  const draw = () => {
    const groups = trailerGroups(app.library.items);
    const reel = groups.flatMap((g) => g.items);
    const on = classicsOn;
    const toggle = classics
      ? h('button', { class: `btn check-toggle${on ? ' on' : ''}`, role: 'checkbox', 'aria-checked': String(on), 'data-key': 'trailers:classics',
        title: `${classics} older trailers from the DVD era, in standard definition with Dolby Digital or DTS 5.1, in with their brands`,
        onclick: () => { classicsOn = !on; draw(); el.querySelector('.check-toggle').focus({ preventScroll: true }); } },
      h('span', { class: 'box' }, on ? icon('check') : null), 'Classics (SD)')
      : null;
    el.replaceChildren(
      h('div', { class: 'topbar' },
        h('button', { class: 'btn btn-icon', onclick: () => app.router.back(), 'aria-label': 'Back' }, icon('back')),
        h('h1', {}, 'Cinema Demos'), h('div', { class: 'spacer' }),
        toggle,
        reel.length > 1
          ? h('button', { class: 'btn btn-primary', onclick: () => app.router.go(`/play/${reel[0].id}?reel=trailers`), 'aria-label': 'Play all' },
            icon('play'), h('span', { class: 'lbl' }, `Play all ${reel.length}`))
          : null),
      h('div', { class: 'scroll' },
        reel.length ? h('div', { class: 'page-intro' }, 'The Dolby, DTS and THX trailers that play before the film in a cinema, with their lossless soundtracks.') : null,
        reel.length
          ? groups.map((g, gi) => section(g, gi))
          : h('div', { class: 'empty' }, 'No trailers yet. Put Dolby, DTS and THX trailers in ', h('code', {}, 'media/trailers'),
            ', one folder per brand (', h('code', {}, 'trailers/Dolby/Spheres.mp4'), '), and run ', h('code', {}, 'scripts/prepare_media.py'),
            ' on TrueHD and DTS files so they play in a browser.')));
  };
  draw();
  root.appendChild(el);
  focusFirst(el);
  return {};
}
