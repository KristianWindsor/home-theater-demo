// Native video playback. Movie scenes and trailers advance by file in shelf or reel order.
import { h, icon, fmtTime, toast } from '../core/dom.js';
import { ctx } from '../core/context.js';
import { settings, setSetting } from '../core/settings.js';
import { checkVideo } from '../core/compat.js';
import { trailerReel } from './trailers.js';
import { films } from '../core/films.js';

const FADE_IN = 0.8;
const FADE_OUT = 1.2;

export function player(root, arg, q) {
  const app = ctx.app;
  const selected = app.items.get(arg);
  if (!selected || selected.kind !== 'video') {
    toast('That video is no longer in the library.', 'warn');
    app.router.back('/movies');
    return {};
  }
  if (app.demo) app.stopDemo();
  app.stopExperience();
  if (app.music.playing) app.music.pause();
  const video = document.getElementById('video');
  const showcase = q.get('showcase') === '1';
  const reel = selected.category === 'trailers' && q.get('reel') === 'trailers';
  const group = selected.film && films(app.library.items).find((g) => g.scenes.some((s) => s.id === selected.id));
  const list = reel ? trailerReel(app.library.items) : !showcase && group ? group.scenes : [selected];
  if (!list.length) {
    app.router.back('/trailers');
    return {};
  }
  const playAll = reel || (group && q.get('scenes') === 'all');
  let idx = Math.max(0, list.findIndex((s) => s.id === selected.id));
  let item = list[idx];
  // Showcase cues are relative to this file. A regular scene always has its full timeline.
  const requestedStart = Number(q.get('t'));
  const start = Number.isFinite(requestedStart) ? Math.max(0, requestedStart) : 0;
  const cueStart = showcase ? start : 0;
  const requestedEnd = Number(q.get('end'));
  const cueEnd = showcase && Number.isFinite(requestedEnd) && requestedEnd > cueStart ? requestedEnd : null;
  let ending = false;
  let idleTimer = 0;
  let raf = 0;
  let generation = 0;
  let fadeIn = false;

  app.setMode('video');
  video.classList.add('on');
  const fade = h('div', { class: 'fade-black' });
  const spinner = h('div', { class: 'spinner' });
  const titleEl = h('div', { class: 'p-title' });
  const sceneEl = h('div', { class: 'p-scene' });
  const timeEl = h('span', { class: 'time' });
  const fill = h('div', { class: 'fill' });
  const buf = h('div', { class: 'buf' });
  const timeline = h('div', { class: 'timeline' }, buf, fill);
  const playBtn = h('button', { class: 'btn btn-icon', onclick: () => toggle(), 'aria-label': 'Play/pause' }, icon('pause'));
  const prev = h('button', { class: 'btn btn-icon', onclick: () => jump(-1), 'aria-label': 'Previous scene' }, icon('prev'));
  const next = h('button', { class: 'btn btn-icon', onclick: () => jump(1), 'aria-label': 'Next scene' }, icon('next'));
  const vol = h('input', { class: 'vol', type: 'range', min: 0, max: 1, step: 0.01, value: settings.volume,
    oninput: (e) => { setSetting('volume', Number(e.target.value)); } });
  const endCard = h('div', { class: 'end-card', style: { display: 'none' } });
  const overlay = h('div', { class: 'overlay' },
    h('div', { class: 'p-top' },
      h('button', { class: 'btn btn-icon', onclick: () => app.router.back(), 'aria-label': 'Back' }, icon('back')),
      h('div', {}, titleEl, sceneEl)),
    h('div', { class: 'p-bottom' },
      timeline,
      h('div', { class: 'controls' },
        list.length > 1 ? prev : null,
        h('button', { class: 'btn btn-icon', onclick: () => seekBy(-10), 'aria-label': 'Back 10 seconds' }, icon('rew')),
        playBtn,
        h('button', { class: 'btn btn-icon', onclick: () => seekBy(10), 'aria-label': 'Forward 10 seconds' }, icon('fwd')),
        list.length > 1 ? next : null, timeEl,
        h('div', { class: 'spacer' }),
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
  // also pause the video (hidden controls ignore taps, see .idle in the CSS)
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
    pause: () => {
      playBtn.replaceChildren(icon('play'));
      if (!showcase && video.paused && !video.ended && !ending) showUi();
    },
    error: () => {
      spinner.classList.remove('on');
      toast(`Can’t play this file here. ${checkVideo(item).messages[0] || ''}`, 'bad', 9000);
    },
    ended: finishScene,
  };
  for (const [k, fn] of Object.entries(onEvent)) video.addEventListener(k, fn);

  function endTime() {
    const duration = video.duration || item.duration || 0;
    return Math.min(cueEnd ?? duration, duration);
  }

  timeline.addEventListener('pointerdown', (e) => {
    const r = timeline.getBoundingClientRect();
    const seekTo = (x) => { video.currentTime = cueStart + Math.max(0, Math.min(1, (x - r.left) / r.width)) * (endTime() - cueStart); };
    seekTo(e.clientX);
    const move = (ev) => seekTo(ev.clientX);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });

  async function load(i, start = cueStart) {
    const token = ++generation;
    const openingFromLibrary = !showcase && token === 1;
    el.classList.toggle('idle', !openingFromLibrary);
    idx = i;
    item = list[i];
    ending = false;
    prev.disabled = idx === 0;
    next.disabled = idx === list.length - 1;
    endCard.style.display = 'none';
    titleEl.textContent = item.film?.title || item.title;
    sceneEl.textContent = reel ? `Cinema Demos · ${i + 1} of ${list.length}` : item.film ? item.title : '';
    if (playAll && !reel) sceneEl.textContent += ` · ${i + 1} of ${list.length}`;
    if (!showcase && token > 1) {
      const query = reel ? '?reel=trailers' : playAll ? '?scenes=all' : '';
      app.router.replaceQuiet(`/play/${encodeURIComponent(item.id)}${query}`);
    }

    // The room TV and player share the video element. Keep the running clock during handoff.
    const handoff = app.tvHandoff === item.id && video.getAttribute('src') === item.url && !video.paused;
    app.tvHandoff = null;
    fadeIn = !handoff && (settings.sceneFades || showcase) && !!(item.film || cueStart || cueEnd);
    if (handoff) {
      el.classList.add('idle');
      return;
    }
    const c = checkVideo(item);
    if (c.level !== 'ok') toast(c.messages[0], c.level === 'bad' ? 'bad' : 'warn', 9000);
    if (video.getAttribute('src') !== item.url) video.src = item.url;
    video.currentTime = Math.max(cueStart, start);
    video.volume = fadeIn ? 0 : settings.volume;
    fade.style.opacity = fadeIn ? 1 : 0;
    spinner.classList.add('on');
    try {
      await video.play();
      if (token === generation && openingFromLibrary) showUi();
    } catch (e) {
      if (token !== generation) return;
      spinner.classList.remove('on');
      if (e.name === 'NotAllowedError') {
        playBtn.replaceChildren(icon('play'));
        showUi();
        toast('Tap play to start.', 'warn', 6000);
      } else if (e.name !== 'AbortError') console.warn('[player] play()', e);
    }
  }

  function finishScene() {
    if (ending) return;
    ending = true;
    video.pause();
    if (showcase && app.showcase?.active) return app.showcase.next();
    if ((playAll || (group && settings.sceneEnd === 'next')) && idx + 1 < list.length) return load(idx + 1);
    endCard.replaceChildren(h('div', { class: 'box' },
      h('h2', {}, reel ? 'Cinema Demos' : item.title),
      h('div', { class: 'row' },
        h('button', { class: 'btn btn-primary', onclick: () => load(playAll ? 0 : idx), 'data-autofocus': true },
          icon('refresh'), playAll ? 'Play again' : 'Replay'),
        idx + 1 < list.length ? h('button', { class: 'btn', onclick: () => jump(1) }, icon('next'), 'Next scene') : null,
        h('button', { class: 'btn', onclick: () => app.router.back() }, icon('back'), 'Back'))));
    endCard.style.display = '';
    endCard.querySelector('[data-autofocus]').focus();
  }

  function jump(dir) {
    const i = idx + dir;
    if (i >= 0 && i < list.length) load(i);
  }

  function toggle() {
    if (ending) load(idx);
    else if (video.paused) video.play().catch(() => {});
    else video.pause();
    showUi();
  }

  function seekBy(s) {
    video.currentTime = Math.max(cueStart, Math.min(endTime(), video.currentTime + s));
    showUi();
  }

  function toggleFs() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
    else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen(); // iPhone: only the native video player goes fullscreen
  }

  const tick = () => {
    const end = endTime();
    const span = Math.max(0, end - cueStart);
    const t = Math.max(0, video.currentTime - cueStart);
    const pct = (v) => `${100 * Math.max(0, Math.min(1, v / (span || 1)))}%`;
    fill.style.width = pct(t);
    buf.style.width = video.buffered.length ? pct(video.buffered.end(video.buffered.length - 1) - cueStart) : '0%';
    const time = `${fmtTime(t)} / ${fmtTime(span)}`;
    if (timeEl.textContent !== time) timeEl.textContent = time;
    if (!ending) {
      let gain = fadeIn ? Math.min(1, t / FADE_IN) : 1;
      if (span && (settings.sceneFades || showcase) && (group || showcase)) {
        gain = Math.min(gain, Math.max(0, (span - t) / FADE_OUT));
      }
      fade.style.opacity = 1 - gain;
      video.volume = settings.volume * gain;
      if (cueEnd !== null && video.currentTime >= cueEnd) finishScene();
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  load(idx, start);

  return {
    unmount() {
      generation++;
      cancelAnimationFrame(raf);
      clearTimeout(idleTimer);
      for (const [k, fn] of Object.entries(onEvent)) video.removeEventListener(k, fn);
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.classList.remove('on');
      app.setMode('room');
    },
    onKey(e) {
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
        case 'n': case 'N': case 'PageDown': case 'MediaTrackNext': jump(1); return true;
        case 'p': case 'P': case 'PageUp': case 'MediaTrackPrevious': jump(-1); return true;
        case 'f': case 'F': toggleFs(); return true;
        case '+': case '=': setSetting('volume', Math.min(1, settings.volume + 0.05)); vol.value = settings.volume; return true;
        case '-': setSetting('volume', Math.max(0, settings.volume - 0.05)); vol.value = settings.volume; return true;
        case 'Escape':
          if (inControls) { document.activeElement.blur(); el.classList.add('idle'); return true; }
          return false;
        default: return false;
      }
    },
  };
}
