// Video player: scenes (their short highlight first, the full sequence on request), play-all, fades, bookmarking.
// The timeline spans the clip that's playing; T (or the Film button) switches it to the whole film.
// Audio stays on the browser's native path.
import { h, icon, fmtTime, toast } from '../core/dom.js';
import { api } from '../core/api.js';
import { ctx } from '../core/context.js';
import { settings, setSetting } from '../core/settings.js';
import { checkVideo } from '../core/compat.js';
import { trailerReel } from './trailers.js';
import { filmOf, filmTitle } from '../core/films.js';

const FADE_IN = 0.8;
const FADE_OUT = 1.2;

/** What a scene plays: its highlight (a short demo cut) when it has one, unless the full sequence is asked for. */
export function sceneCut(s, full = false) {
  const hl = !full && s.highlight;
  return hl ? { start: hl.start, end: hl.end, cut: 'highlight' } : { start: s.start, end: s.end, cut: s.highlight ? 'full' : null };
}

/** A playlist entry for one of a film's parts (core/films.js): a scene of the film, or a clip (all of its file). */
function partEntry(p) {
  return p.clip ? { item: p.item, start: 0, end: null, title: p.item.title }
    : { item: p.item, ...sceneCut(p.scene), title: p.scene.title, scene: p.i };
}

/** A film's parts in film order: its scenes and its clips. Not a film (a demo): the item's own scenes. */
function partsOf(app, item) {
  const g = filmOf(app.library.items, item);
  if (g) return g.parts;
  return (item.scenes || []).map((s, i) => ({ item, scene: s, i, at: s.start })).filter((p) => p.at !== null).sort((a, b) => a.at - b.at);
}

// queue: true = several entries that play back to back (Play all scenes, the trailer reel)
function buildPlaylist(app, arg, q) {
  const item = app.items.get(arg);
  if (!item) return { list: [] };
  if (q.get('reel') === 'trailers') {
    // every trailer back to back, from this one on (Play all on the Cinema Demos page)
    const list = trailerReel(app.library.items).map((v) => ({ item: v, start: 0, end: null, title: v.title }));
    return { title: 'Cinema Demos', queue: true, reel: 'trailers', list, first: Math.max(0, list.findIndex((e) => e.item.id === item.id)) };
  }
  if (q.get('scenes') === 'all') {
    // the film's scenes and its clips (scenes cut out as their own files), in film order
    const list = partsOf(app, item).map(partEntry);
    return { title: filmTitle(item), root: item.id, queue: true, list, first: Math.min(Math.max(0, Number(q.get('at')) || 0), Math.max(0, list.length - 1)) };
  }
  if (q.get('scene') !== null) {
    const i = Number(q.get('scene'));
    const s = (item.scenes || [])[i];
    if (s && s.start !== null) return { title: item.title, list: [{ item, ...sceneCut(s, q.get('full') === '1'), title: s.title, scene: i }], sceneNav: true };
  }
  // a stretch of the film: from t, to end when given (the showcase plays one this way). A clip is one of its film's
  // scenes: its name goes under the film's, and Next scene carries on through the film's scenes.
  const end = q.get('end') !== null && Number.isFinite(Number(q.get('end'))) ? Number(q.get('end')) : null;
  return { title: filmTitle(item), list: [{ item, start: Number(q.get('t')) || 0, end, title: item.film ? item.title : null }],
    showcase: q.get('showcase') === '1', sceneNav: !!item.film };
}

export function player(root, arg, q) {
  const app = ctx.app;
  if (app.demo) app.stopDemo();
  app.stopExperience();
  if (app.music.playing) app.music.pause();
  const video = document.getElementById('video');
  const pl = buildPlaylist(app, arg || '', q);
  if (!pl.list.length) {
    toast('Nothing to play.', 'warn');
    app.router.back();
    return {};
  }
  app.setMode('video');
  video.classList.add('on');
  let idx = 0;
  let entry = null;
  let ending = false;
  let idleTimer = 0;
  let raf = 0;
  let input = null;
  // the timeline spans the clip that's playing (a scene, its highlight) unless it's switched to the whole film
  let filmMode = settings.playerTimeline === 'film';

  const fade = h('div', { class: 'fade-black', style: { opacity: 1 } });
  const spinner = h('div', { class: 'spinner' });
  const titleEl = h('div', { class: 'p-title' });
  const sceneEl = h('div', { class: 'p-scene' });
  const timeMain = h('span');
  const filmTime = h('span', { class: 'film-time' });
  const timeEl = h('span', { class: 'time' }, timeMain, filmTime);
  const fill = h('div', { class: 'fill' });
  const buf = h('div', { class: 'buf' });
  const timeline = h('div', { class: 'timeline' }, buf, fill);
  const fullBtn = h('button', { class: 'btn small', onclick: () => fullSequence(false), title: 'Carry on into the whole scene' }, icon('layers'), h('span', { class: 'lbl' }, 'Full sequence'));
  const modeBtn = h('button', { class: 'btn small', onclick: () => setFilmMode(!filmMode), title: 'Timeline: this clip or the whole film (T)' }, icon('film'), h('span', { class: 'lbl' }, 'Whole film'));
  const playBtn = h('button', { class: 'btn btn-icon', onclick: () => toggle(), 'aria-label': 'Play/pause' }, icon('pause'));
  const vol = h('input', { class: 'vol', type: 'range', min: 0, max: 1, step: 0.01, value: settings.volume,
    oninput: (e) => { video.volume = Number(e.target.value); setSetting('volume', video.volume); } });
  const endCard = h('div', { class: 'end-card', style: { display: 'none' } });
  const inputBox = h('div', { style: { display: 'none' } });
  const overlay = h('div', { class: 'overlay' },
    h('div', { class: 'p-top' },
      h('button', { class: 'btn btn-icon', onclick: () => app.router.back(), 'aria-label': 'Back' }, icon('back')),
      h('div', {}, titleEl, sceneEl), fullBtn, h('div', { style: { flex: 1 } }), inputBox),
    h('div', { class: 'p-bottom' },
      timeline,
      h('div', { class: 'controls' },
        h('button', { class: 'btn btn-icon', onclick: () => jumpScene(-1), 'aria-label': 'Previous scene' }, icon('prev')),
        h('button', { class: 'btn btn-icon', onclick: () => seekBy(-10), 'aria-label': 'Back 10 seconds' }, icon('rew')),
        playBtn,
        h('button', { class: 'btn btn-icon', onclick: () => seekBy(10), 'aria-label': 'Forward 10 seconds' }, icon('fwd')),
        h('button', { class: 'btn btn-icon', onclick: () => jumpScene(1), 'aria-label': 'Next scene' }, icon('next')),
        timeEl,
        h('div', { class: 'spacer' }),
        modeBtn,
        h('button', { class: 'btn small', onclick: () => bookmark(), title: 'Add a scene starting now (B)' }, icon('marker'), 'Mark scene'),
        icon('volume', 'vol-icon'), vol,
        h('button', { class: 'btn btn-icon', onclick: () => toggleFs(), 'aria-label': 'Fullscreen' }, icon('full')))));
  const el = h('div', { class: 'screen player' }, fade, spinner, overlay, endCard);
  root.appendChild(el);

  const showUi = () => {
    el.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (!video.paused && !el.contains(document.activeElement)) el.classList.add('idle');
      else if (!video.paused && document.activeElement && !overlay.contains(document.activeElement)) el.classList.add('idle');
    }, 3000);
  };
  // a mouse reveals the controls by moving; a finger by tapping. A tap that only woke the controls doesn't
  // also pause the film (hidden controls ignore taps, see .idle in the CSS)
  let woke = false;
  el.addEventListener('pointermove', showUi);
  el.addEventListener('pointerdown', (e) => {
    woke = e.pointerType !== 'mouse' && el.classList.contains('idle');
    showUi();
  }, true);
  el.addEventListener('click', (e) => {
    if (e.target !== el && e.target !== overlay) return;
    if (woke) woke = false;
    else toggle();
  });

  const onEvent = {
    waiting: () => spinner.classList.add('on'),
    playing: () => { spinner.classList.remove('on'); playBtn.replaceChildren(icon('pause')); },
    pause: () => { playBtn.replaceChildren(icon('play')); showUi(); },
    error: () => {
      spinner.classList.remove('on');
      const c = checkVideo(entry.item);
      toast(`Can’t play this file here. ${c.messages[0] || ''}`, 'bad', 9000);
    },
    progress: () => drawTimeline(),
  };
  for (const [k, fn] of Object.entries(onEvent)) video.addEventListener(k, fn);

  const hasClip = () => !!entry && (entry.start > 0 || !!entry.end);
  const filmLength = () => video.duration || (entry && entry.item.duration) || 1;
  /** The stretch of film the timeline shows: the clip playing, or the whole film. */
  function range() {
    const d = filmLength();
    if (filmMode || !hasClip()) return [0, d];
    return [entry.start || 0, Math.min(d, entry.end ?? d)];
  }

  function drawTimeline() {
    const [a, b] = range();
    const span = Math.max(0.001, b - a);
    const pct = (t) => `${Math.max(0, Math.min(100, ((t - a) / span) * 100))}%`;
    timeline.querySelectorAll('.mark, .span').forEach((m) => m.remove());
    const clip = !filmMode && hasClip();
    timeline.classList.toggle('clip', clip);
    if (!clip) {
      // the whole film: every scene marked
      for (const s of (entry && entry.item.scenes) || []) {
        if (s.start === null) continue;
        if (s.end) timeline.appendChild(h('div', { class: 'span', style: { left: pct(s.start), width: `${((s.end - s.start) / span) * 100}%` } }));
        timeline.appendChild(h('div', { class: 'mark', title: s.title, style: { left: pct(s.start) } }));
      }
    } else if (entry.cut === 'full') {
      // the full sequence: where its highlight sits
      const hl = ((entry.item.scenes || [])[entry.scene] || {}).highlight;
      if (hl) timeline.appendChild(h('div', { class: 'span', title: 'Highlight', style: { left: pct(hl.start), width: `${((hl.end - hl.start) / span) * 100}%` } }));
    }
    try {
      if (video.buffered.length) buf.style.width = pct(video.buffered.end(video.buffered.length - 1));
    } catch { /* ignore */ }
    modeBtn.hidden = !hasClip();
    modeBtn.classList.toggle('active', filmMode);
    modeBtn.setAttribute('aria-pressed', String(filmMode));
    fullBtn.hidden = !entry || entry.cut !== 'highlight';
  }

  function setFilmMode(on, remember = true) {
    filmMode = on;
    if (remember) setSetting('playerTimeline', on ? 'film' : 'clip');
    drawTimeline();
    showUi();
  }

  /** From a scene's highlight to the whole scene: carry on from here, or (fromStart) play it from its beginning. */
  function fullSequence(fromStart) {
    const s = entry && (entry.item.scenes || [])[entry.scene];
    if (!s || entry.cut !== 'highlight') return;
    pl.list[idx] = { ...entry, start: s.start, end: s.end, cut: 'full' };
    if (fromStart) return load(idx);
    entry = pl.list[idx];
    ending = false;
    app.router.replaceQuiet(`/play/${encodeURIComponent(entry.item.id)}?scene=${entry.scene}&full=1`);
    sceneEl.textContent = sceneLine();
    drawTimeline();
    showUi();
  }

  const sceneLine = () => {
    const name = entry.title && entry.title !== filmTitle(entry.item) ? entry.title : '';
    if (!name) return '';
    if (entry.cut === 'highlight') return `${name} · highlight`;
    if (entry.cut === 'full') return `${name} · full sequence`;
    return name;
  };

  timeline.addEventListener('pointerdown', (e) => {
    const r = timeline.getBoundingClientRect();
    const [a, b] = range();
    const seekTo = (x) => { video.currentTime = a + Math.max(0, Math.min(1, (x - r.left) / r.width)) * (b - a); };
    seekTo(e.clientX);
    const move = (ev) => seekTo(ev.clientX);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });

  function rampVolume(to, seconds) {
    const from = video.volume;
    const t0 = performance.now();
    return new Promise((resolve) => {
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / (seconds * 1000));
        video.volume = from + (to - from) * k;
        if (k < 1) requestAnimationFrame(step);
        else resolve();
      };
      step();
    });
  }

  async function load(i) {
    idx = i;
    entry = pl.list[i];
    ending = false;
    // the showcase flew into the room's TV with this already playing on it (core/tvintro.js): carry on, no reload
    const handoff = app.tvHandoff;
    app.tvHandoff = null;
    if (handoff && handoff === entry.item.id && video.getAttribute('src') === entry.item.url && !video.paused) {
      titleEl.textContent = filmTitle(entry.item);
      sceneEl.textContent = sceneLine();
      fade.style.transition = 'none';
      fade.style.opacity = 0;
      drawTimeline();
      el.classList.add('idle'); // the controls stay away until the mouse moves
      return;
    }
    // the address bar follows what's playing, so a refresh or a shared link opens this scene
    const id = encodeURIComponent(entry.item.id);
    if (pl.reel) app.router.replaceQuiet(`/play/${id}?reel=${pl.reel}`);
    else if (pl.queue) app.router.replaceQuiet(`/play/${encodeURIComponent(pl.root)}?scenes=all&at=${i}`);
    else if (entry.scene !== undefined && entry.scene !== null) app.router.replaceQuiet(`/play/${id}?scene=${entry.scene}${entry.cut === 'full' ? '&full=1' : ''}`);
    else if (entry.item.film) app.router.replaceQuiet(`/play/${id}?t=0`);
    endCard.style.display = 'none';
    if (pl.reel) {
      titleEl.textContent = entry.item.title;
      sceneEl.textContent = `${pl.title} · ${i + 1} of ${pl.list.length}`;
    } else {
      titleEl.textContent = pl.queue ? `${pl.title} — ${i + 1}/${pl.list.length}` : filmTitle(entry.item);
      sceneEl.textContent = sceneLine();
    }
    const fades = (settings.sceneFades || pl.showcase) && (entry.start > 0 || entry.end || entry.item.film);
    fade.style.transition = 'none';
    fade.style.opacity = fades ? 1 : 0;
    const c = checkVideo(entry.item);
    if (c.level !== 'ok' && i === 0) toast(c.messages[0], c.level === 'bad' ? 'bad' : 'warn', 9000);
    const url = entry.item.url;
    if (!video.src.endsWith(url)) {
      video.src = url;
      await new Promise((r) => video.addEventListener('loadedmetadata', r, { once: true }));
    }
    video.volume = fades ? 0 : settings.volume;
    video.currentTime = entry.start || 0;
    spinner.classList.add('on');
    try {
      await video.play();
    } catch (e) {
      if (e && e.name === 'NotAllowedError') {
        // the browser wants a tap before it plays sound (iPhone, e.g. after a reload landed here): say so, rather
        // than a spinner over a black frame
        spinner.classList.remove('on');
        playBtn.replaceChildren(icon('play'));
        toast('Tap play to start.', 'warn', 6000);
      } else if (!e || e.name !== 'AbortError') console.warn('[player] play()', e);
    }
    drawTimeline();
    requestAnimationFrame(() => {
      fade.style.transition = `opacity ${FADE_IN}s ease`;
      fade.style.opacity = 0;
    });
    if (fades) rampVolume(settings.volume, FADE_IN);
    showUi();
  }

  async function finishScene() {
    if (ending) return;
    ending = true;
    const inShowcase = pl.showcase && app.showcase && app.showcase.active;
    const auto = pl.queue || settings.sceneEnd === 'next';
    if (settings.sceneEnd === 'continue' && !pl.queue && !inShowcase) return;
    if (settings.sceneFades || inShowcase) {
      // the fade starts FADE_OUT before the endpoint and lands on black exactly at it
      const left = entry.end ? Math.max(0.15, entry.end - video.currentTime) : FADE_OUT;
      fade.style.transition = `opacity ${left}s ease`;
      fade.style.opacity = 1;
      await rampVolume(0, left);
    }
    video.pause();
    if (inShowcase) return app.showcase.next(); // the showcase moves on to its next step
    if (auto && idx + 1 < pl.list.length) return load(idx + 1);
    if (auto && pl.sceneNav) return jumpScene(1, true);
    endCard.replaceChildren(h('div', { class: 'box' },
      h('h2', {}, pl.reel ? pl.title : entry.title || 'Done'),
      h('div', { class: 'row' },
        h('button', { class: 'btn btn-primary', onclick: () => load(pl.reel ? 0 : idx), 'data-autofocus': true }, icon('refresh'), pl.reel ? 'Play again' : 'Replay'),
        entry.cut === 'highlight' ? h('button', { class: 'btn', onclick: () => fullSequence(true) }, icon('layers'), 'Full sequence') : null,
        nextSceneOf(entry) ? h('button', { class: 'btn', onclick: () => jumpScene(1) }, icon('next'), 'Next scene') : null,
        pl.reel ? null : h('button', { class: 'btn', onclick: () => keepWatching() }, icon('play'), 'Keep watching'),
        h('button', { class: 'btn', onclick: () => app.router.back() }, icon('back'), 'Back'))));
    endCard.style.display = '';
    const f = endCard.querySelector('[data-autofocus]');
    if (f) f.focus();
  }

  // past the end of the clip, into the rest of the film: the timeline goes to the whole film too
  function keepWatching() {
    endCard.style.display = 'none';
    fade.style.opacity = 0;
    video.volume = settings.volume;
    entry = { ...entry, end: null };
    pl.list[idx] = entry;
    ending = false;
    setFilmMode(true, false);
    video.play();
  }

  /** The film's next (or previous) part from here: one of its scenes, or a clip. A clip sits at "at" in the film. */
  function nextSceneOf(e, dir = 1) {
    const parts = partsOf(app, e.item);
    const now = e.item.film ? (e.item.at ?? Infinity) + video.currentTime : video.currentTime;
    if (dir > 0) return parts.find((p) => p.at > now + 1) || null;
    const before = parts.filter((p) => p.at < now - 3);
    return before[before.length - 1] || null;
  }

  function jumpScene(dir, fromEnd = false) {
    if (pl.queue) {
      const j = idx + dir;
      if (j >= 0 && j < pl.list.length) load(j);
      return;
    }
    const p = nextSceneOf(entry, dir);
    if (!p) {
      if (fromEnd) app.router.back();
      return;
    }
    pl.list[0] = partEntry(p);
    pl.sceneNav = true;
    load(0);
  }

  function toggle() {
    if (video.paused) video.play().catch(() => {});
    else video.pause();
    showUi();
  }

  function seekBy(s) {
    video.currentTime = Math.max(0, Math.min((video.duration || 0) - 0.5, video.currentTime + s));
    showUi();
  }

  function toggleFs() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
    else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen(); // iPhone: only the native video player goes fullscreen
  }

  async function saveScenes(scenes, msg) {
    try {
      const r = await api.saveScenes(entry.item.id, scenes);
      entry.item.scenes = r.scenes;
      drawTimeline();
      toast(msg);
    } catch (e) {
      toast(`Couldn’t save: ${e.message}`, 'bad');
    }
  }

  function bookmark() {
    const t = Math.round(video.currentTime * 10) / 10;
    const n = (entry.item.scenes || []).length + 1;
    // scenes listed in the catalog without a time yet are offered first
    const untimed = (entry.item.scenes || []).find((s) => s.start === null);
    showUi();
    input = h('input', { class: 'input', value: untimed ? untimed.title : `Scene ${n}`, style: { width: '18rem' },
      onkeydown: (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          const title = e.target.value.trim() || `Scene ${n}`;
          inputBox.style.display = 'none';
          input = null;
          const existing = (entry.item.scenes || []).map((s) => ({ ...s }));
          const slot = existing.find((s) => s.start === null && s.title === title);
          if (slot) slot.start = t;
          else existing.push({ title, start: t, end: null });
          const scenes = existing.sort((a, b) => (a.start ?? 1e12) - (b.start ?? 1e12));
          saveScenes(scenes, `${slot ? 'Set' : 'Added'} “${title}” at ${fmtTime(t)}. Press E where it should end.`);
        } else if (e.key === 'Escape') {
          inputBox.style.display = 'none';
          input = null;
        }
      } });
    inputBox.replaceChildren(h('div', { class: 'row' }, h('span', { class: 'muted' }, `New scene at ${fmtTime(t)}:`), input));
    inputBox.style.display = '';
    input.focus();
    input.select();
  }

  function setEnd() {
    const t = Math.round(video.currentTime * 10) / 10;
    const scenes = (entry.item.scenes || []).map((s) => ({ ...s }));
    const cand = scenes.filter((s) => s.start !== null && s.start < t).sort((a, b) => b.start - a.start)[0];
    if (!cand) {
      toast('No scene starts before this point. Press B to add one first.', 'warn');
      return;
    }
    cand.end = t;
    saveScenes(scenes, `“${cand.title}” now ends at ${fmtTime(t)}.`);
  }

  const tick = () => {
    if (entry) {
      const d = video.duration || entry.item.duration || 0;
      const t = video.currentTime;
      const long = d >= 3600;
      const [a, b] = range();
      fill.style.width = `${Math.max(0, Math.min(100, ((t - a) / Math.max(0.001, b - a)) * 100))}%`;
      let text, film = '';
      if (!filmMode && hasClip()) {
        // clip time, with where it is in the film beside it
        text = `${fmtTime(Math.max(0, t - a))} / ${fmtTime(b - a)}`;
        film = `${fmtTime(t, long)} in the film`;
      } else {
        const rel = entry.end ? ` · scene ${fmtTime(Math.max(0, entry.end - t))} left` : '';
        text = `${fmtTime(t, long)} / ${fmtTime(d, long)}${rel}`;
      }
      if (timeMain.textContent !== text) timeMain.textContent = text;
      if (filmTime.textContent !== film) filmTime.textContent = film;
      if (entry.end && !ending && t >= entry.end - (settings.sceneFades || pl.showcase ? FADE_OUT : 0)) finishScene();
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  video.addEventListener('ended', finishScene);
  load(pl.first || 0);

  return {
    unmount() {
      cancelAnimationFrame(raf);
      clearTimeout(idleTimer);
      for (const [k, fn] of Object.entries(onEvent)) video.removeEventListener(k, fn);
      video.removeEventListener('ended', finishScene);
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.classList.remove('on');
      app.setMode('room');
    },
    onKey(e) {
      if (input) return false;
      const inControls = overlay.contains(document.activeElement) || endCard.contains(document.activeElement);
      showUi();
      switch (e.key) {
        case ' ': case 'k': case 'K': case 'MediaPlayPause':
          if (inControls && e.key === ' ') return false;
          toggle(); return true;
        case 'ArrowLeft': case 'j': case 'J':
          if (inControls && e.key === 'ArrowLeft') return false;
          seekBy(e.shiftKey ? -60 : -10); return true;
        case 'ArrowRight': case 'l': case 'L':
          if (inControls && e.key === 'ArrowRight') return false;
          seekBy(e.shiftKey ? 60 : 10); return true;
        case 'ArrowUp': case 'ArrowDown':
          if (inControls) return false;
          playBtn.focus(); return true;
        case 'n': case 'N': case 'PageDown': case 'MediaTrackNext': jumpScene(1); return true;
        case 'p': case 'P': case 'PageUp': case 'MediaTrackPrevious': jumpScene(-1); return true;
        case 'f': case 'F': toggleFs(); return true;
        case 't': case 'T':
          if (!hasClip()) return false;
          setFilmMode(!filmMode); return true;
        case 'b': case 'B': bookmark(); return true;
        case 'e': case 'E': setEnd(); return true;
        case '+': case '=': video.volume = Math.min(1, video.volume + 0.05); setSetting('volume', video.volume); vol.value = video.volume; return true;
        case '-': video.volume = Math.max(0, video.volume - 0.05); setSetting('volume', video.volume); vol.value = video.volume; return true;
        case 'Escape':
          if (inControls) { document.activeElement.blur(); el.classList.add('idle'); return true; }
          return false;
        default: return false;
      }
    },
  };
}
