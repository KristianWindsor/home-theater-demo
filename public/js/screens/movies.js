// Movie Scenes (one row of scenes per film, clips included), movie detail (scenes, chapters, compatibility) and the
// scene editor.
import { h, icon, fmtTime, fmtTimePrecise, parseTime, fmtBytes, toast } from '../core/dom.js';
import { api } from '../core/api.js';
import { ctx } from '../core/context.js';
import { focusFirst } from '../core/nav.js';
import { checkVideo, prettyCodec, channelsLabel, defaultAudio } from '../core/compat.js';
import { films, filmOf } from '../core/films.js';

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
      h('div', { class: 'meta' }, [item.year, fmtTime(item.duration), item.scenes && item.scenes.length ? `${item.scenes.length} scenes` : null].filter(Boolean).join(' · '))));
}

// A frame a little way into the scene: the first second or two is often a black transition.
function sceneThumbTime(s) {
  const len = s.end !== null ? s.end - s.start : 60;
  return s.start + Math.min(20, Math.max(1.5, len * 0.25));
}

/**
 * One scene as a tile: click to play it. A long scene with a highlight (a short demo cut) plays that, and the tile
 * says how long it is; the full sequence is a button away in the player.
 */
function sceneTile(item, s, i, { autofocus = false, href = null } = {}) {
  const app = ctx.app;
  const has = s.start !== null;
  const long = item.duration >= 3600;
  const hl = has ? s.highlight : null;
  const full = has && s.end !== null ? s.end - s.start : null;
  const plays = hl ? hl.end - hl.start : full;
  return h('button', {
    class: 'card scene',
    'data-autofocus': autofocus || null,
    'data-key': `scene:${item.id}:${i}`,
    onclick: () => (has ? app.router.go(href || `/play/${item.id}?scene=${i}`) : toast('This scene has no start time yet. Set one in Edit scenes or with B in the player.', 'warn')),
  },
  h('div', { class: 'thumb' },
    has ? h('img', { src: api.thumb(item.id, sceneThumbTime(hl || s), 640), alt: '', loading: 'lazy' }) : null,
    s.star ? h('span', { class: 'star' }, icon('starFill')) : null,
    hl ? h('span', { class: 'badge gold hl' }, 'Highlight') : null,
    h('span', { class: 'badge time' }, !has ? 'no time yet' : plays !== null ? fmtTime(plays) : `from ${fmtTime(s.start, long)}`)),
  h('div', { class: 'body' },
    h('div', { class: 'title' }, s.title),
    hl ? h('div', { class: 'meta' }, `Full sequence ${fmtTime(full)}`) : null,
    (hl && hl.note) || s.note ? h('div', { class: 'note' }, (hl && hl.note) || s.note) : null));
}

/** One of a film's parts (see core/films.js) as a tile: a scene of the film, or a clip, which plays its whole file. */
function partTile(p, opts = {}) {
  if (!p.clip) return sceneTile(p.item, p.scene, p.i, opts);
  const c = p.item;
  return sceneTile(c, { title: c.title, start: 0, end: c.duration, note: c.description, star: c.star }, 0,
    { ...opts, href: `/play/${c.id}?t=0` });
}

const sceneCount = (n) => (n ? `${n} scene${n === 1 ? '' : 's'}` : null);

/**
 * One film on the Movies page: its title and Play/Details, then all its scenes and clips in film order as one row
 * (starred ones are the highlights). A film without either shows its own card instead. A film that's only here as
 * clips has no Play film or Details.
 */
function shelf(g, { autofocus = false, observers }) {
  const app = ctx.app;
  const item = g.film;
  const row = h('div', { class: 'shelf-row' }, g.parts.length
    ? g.parts.map((p, n) => partTile(p, { autofocus: autofocus && n === 0 }))
    : videoCard(item, () => app.router.go(`/movie/${item.id}`), autofocus));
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
        h('div', { class: 'meta' }, [g.year, item ? fmtTime(item.duration) : null, sceneCount(g.parts.length)].filter(Boolean).join(' · '))),
      h('div', { class: 'badges' }, badges(item || g.clips[0])),
      h('div', { class: 'spacer' }),
      h('div', { class: 'shelf-actions' },
        item ? h('button', { class: 'btn', onclick: () => app.router.go(`/play/${item.id}?t=0`), 'data-key': `film:${item.id}` }, icon('play'), h('span', { class: 'lbl' }, 'Play film')) : null,
        item ? h('button', { class: 'btn', onclick: () => app.router.go(`/movie/${item.id}`), 'data-key': `details:${item.id}` }, icon('info'), h('span', { class: 'lbl' }, 'Details')) : null,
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
        : h('div', { class: 'empty' }, 'No movies yet. Put video files in ', h('code', {}, 'media/movies'),
          '. MKV and MP4 work; run ', h('code', {}, 'scripts/prepare_media.py'), ' on Blu-ray rips so their audio plays in a browser.')));
  root.appendChild(el);
  focusFirst(el);
  return { unmount: () => observers.forEach((o) => o.disconnect()) };
}

// ------------------------------------------------------------------ detail
export function movie(root, id) {
  const app = ctx.app;
  app.setMode('room');
  let item = app.items.get(id);
  if (!item) {
    root.appendChild(h('div', { class: 'screen scrim' }, topbar('Not found'), h('div', { class: 'scroll' }, h('div', { class: 'empty' }, 'That file is no longer in the library.'))));
    return {};
  }
  let editing = false;
  const el = h('div', { class: 'screen scrim' });
  root.appendChild(el);
  const unsub = app.on('library', () => {
    const fresh = app.items.get(id);
    if (fresh && !editing) {
      item = fresh;
      render();
    }
  });

  function render() {
    const p = item.probe || {};
    const c = checkVideo(item);
    const scenes = item.scenes || [];
    // the film's scenes and its clips in film order (core/films.js), then any scene with no time yet
    const own = scenes.map((s, i) => ({ item, scene: s, i }));
    const untimed = own.filter((x) => x.scene.start === null);
    const g = filmOf(app.library.items, item);
    const timed = g && g.film && g.film.id === item.id ? g.parts : own.filter((x) => x.scene.start !== null);
    const parts = [...timed, ...untimed];
    const playable = timed;
    const v = p.video;
    el.replaceChildren(
      topbar({ demos: 'Demo', trailers: 'Cinema demo' }[item.category] || 'Movie'),
      h('div', { class: 'scroll' },
        h('div', { class: 'hero' },
          h('div', { class: 'hero-bg', style: { backgroundImage: `url("${api.thumb(item.id, item.duration * 0.3, 1280)}")` } }),
          h('div', { class: 'hero-info' },
            h('h2', { class: 'hero-title' }, item.title),
            h('div', { class: 'hero-meta' }, [item.year, fmtTime(item.duration), fmtBytes(item.size),
              v ? `${prettyCodec(v.codec)} ${v.width}×${v.height}${v.fps ? ` ${Math.round(v.fps * 100) / 100} fps` : ''}${v.bitDepth > 8 ? ` ${v.bitDepth}-bit` : ''}` : null].filter(Boolean).join(' · ')),
            h('div', { class: 'chips' }, badges(item)),
            item.description ? h('div', { class: 'muted' }, item.description) : null,
            h('div', { class: 'hero-actions' },
              h('button', { class: 'btn btn-primary', onclick: () => app.router.go(`/play/${item.id}?t=0`), 'data-autofocus': true }, icon('play'), 'Play'),
              playable.length ? h('button', { class: 'btn', onclick: () => app.router.go(`/play/${item.id}?scenes=all`) }, icon('layers'), `Play all ${sceneCount(playable.length)}`) : null,
              app.library.server && app.library.server.sceneEdits !== false
                ? h('button', { class: 'btn', onclick: () => { editing = !editing; render(); } }, icon('edit'), editing ? 'Done editing' : 'Edit scenes') : null),
            c.messages.length ? h('div', { class: `notice ${c.level === 'ok' ? 'ok' : ''}` }, icon(c.level === 'ok' ? 'info' : 'warn'), h('div', {}, c.messages.map((m) => h('div', {}, m)))) : null,
            p.audio && p.audio.length > 1 ? h('div', { class: 'dim' }, `Audio tracks: ${p.audio.map((a, i) => `${i + 1}. ${prettyCodec(a.codec, a.profile)} ${channelsLabel(a)}${a.lang ? ` ${a.lang}` : ''}${a.default ? ' (default)' : ''}`).join('   ')}`) : null)),
        editing ? editor() : null,
        !editing ? [
          h('div', { class: 'section-title' }, 'Scenes'),
          parts.length
            ? h('div', { class: 'scene-list' }, parts.map((x) => partTile(x)))
            : h('div', { class: 'empty' }, 'No scenes yet. Use ', h('b', {}, 'Edit scenes'), ' here, or press ', h('b', {}, 'B'),
              ' while watching to bookmark the current moment as a scene and ', h('b', {}, 'E'), ' to mark where it ends.'),
          p.chapters && p.chapters.length ? [
            h('div', { class: 'section-title' }, 'Chapters (from the file)'),
            h('div', { class: 'chapters' }, p.chapters.map((ch) => h('button', { class: 'chapter', onclick: () => app.router.go(`/play/${item.id}?t=${ch.start}`) },
              h('span', { class: 't' }, fmtTime(ch.start, item.duration >= 3600)), h('span', {}, ch.title)))),
          ] : null,
        ] : null));
    focusFirst(el);
  }

  function editor() {
    const rows = (item.scenes || []).map((s) => ({ ...s }));
    const list = h('div', { class: 'editor' });
    const drawRows = () => {
      list.replaceChildren(...rows.map((r, i) => {
        const timeInput = (key) => h('input', {
          class: 'input mono', value: r[key] === null || r[key] === undefined ? '' : fmtTimePrecise(r[key]), placeholder: key === 'start' ? 'h:mm:ss' : 'end (optional)',
          oninput: (e) => {
            const t = parseTime(e.target.value);
            e.target.classList.toggle('invalid', Number.isNaN(t));
            if (!Number.isNaN(t)) r[key] = t;
          },
        });
        return h('div', { class: 'edit-row' },
          h('div', { class: 'n' }, i + 1),
          h('input', { class: 'input', value: r.title, oninput: (e) => { r.title = e.target.value; } }),
          timeInput('start'), timeInput('end'),
          h('button', { class: `btn btn-icon ${r.star ? 'active' : ''}`, title: 'Star (marks it as a highlight)', onclick: (e) => { r.star = !r.star; e.currentTarget.classList.toggle('active', r.star); } }, icon(r.star ? 'starFill' : 'star')),
          h('button', { class: 'btn btn-icon', title: 'Delete', onclick: () => { rows.splice(i, 1); drawRows(); } }, icon('trash')));
      }));
    };
    drawRows();
    const save = async () => {
      rows.sort((a, b) => (a.start ?? 1e12) - (b.start ?? 1e12));
      try {
        const res = await api.saveScenes(item.id, rows);
        item.scenes = res.scenes;
        editing = false;
        toast('Scenes saved.');
        render();
      } catch (e) {
        toast(`Couldn’t save: ${e.message}`, 'bad');
      }
    };
    return h('div', {},
      h('div', { class: 'section-title' }, 'Edit scenes'),
      h('div', { class: 'help' }, 'Times look like 1:23:45 (or 83:45, or seconds). The end is optional: without it a scene plays to the end of the film. ',
        'Tip: in the player, press B to add a scene at the current moment and E to set its end.'),
      list,
      h('div', { class: 'row', style: { marginTop: '0.8rem' } },
        h('button', { class: 'btn', onclick: () => { rows.push({ title: `Scene ${rows.length + 1}`, start: null, end: null, star: false }); drawRows(); } }, icon('plus'), 'Add scene'),
        h('button', { class: 'btn btn-primary', onclick: save }, icon('check'), 'Save'),
        h('button', { class: 'btn', onclick: () => { editing = false; render(); } }, 'Cancel'),
        item.scenesEdited ? h('button', { class: 'btn btn-ghost', onclick: async () => { const r = await api.resetScenes(item.id); item.scenes = r.scenes; item.scenesEdited = false; editing = false; render(); } }, 'Revert to catalog') : null));
  }

  render();
  return { unmount: unsub };
}
