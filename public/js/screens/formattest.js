// Format test (Settings): short channel-ID clips from media/formats, played through the speakers while every channel
// the browser decodes is metered. It shows what this browser really decodes, how many channels come out, and which
// channel each speaker's voice arrives in, where the capability table above only has canPlayType's word for it.
// The clips are third-party test files (not in the repo: media/ is gitignored); a missing one just says so.
import { h, icon, toast } from '../core/dom.js';

const L = {
  '2.0': ['FL', 'FR'],
  '3.0': ['FL', 'FR', 'FC'],
  '4.0': ['FL', 'FR', 'BL', 'BR'],
  quad: ['FL', 'FR', 'SL', 'SR'],
  '5.0': ['FL', 'FR', 'FC', 'SL', 'SR'],
  '5.1': ['FL', 'FR', 'FC', 'LFE', 'SL', 'SR'],
  '6.1': ['FL', 'FR', 'FC', 'LFE', 'BC', 'SL', 'SR'],
  '7.1': ['FL', 'FR', 'FC', 'LFE', 'BL', 'BR', 'SL', 'SR'],
};

// layout = the file's channel order (WAV/FLAC order), i.e. what each decoded channel should be
export const FORMAT_TESTS = [
  { file: 'FLAC 2.0.flac', label: 'FLAC 2.0', layout: L['2.0'] },
  { file: 'FLAC 3.0.flac', label: 'FLAC 3.0', layout: L['3.0'] },
  { file: 'FLAC 4.0.flac', label: 'FLAC 4.0', layout: L['4.0'] },
  { file: 'FLAC 5.0.flac', label: 'FLAC 5.0', layout: L['5.0'] },
  { file: 'FLAC 5.1.flac', label: 'FLAC 5.1', layout: L['5.1'] },
  { file: 'FLAC 6.1.flac', label: 'FLAC 6.1', layout: L['6.1'] },
  { file: 'FLAC 7.1.flac', label: 'FLAC 7.1', layout: L['7.1'] },
  { file: 'LPCM 7.1.wav', label: 'PCM 7.1 (WAV)', layout: L['7.1'] },
  { file: 'AAC 7.1.mp4', label: 'AAC 7.1', layout: L['7.1'] },
  { file: 'AC-3 5.1.mp4', label: 'Dolby Digital 5.1', layout: L['5.1'] },
  { file: 'E-AC-3 5.1.mp4', label: 'Dolby Digital Plus 5.1', layout: L['5.1'] },
  { file: 'DTS-HD MA 4.0.mp4', label: 'DTS-HD MA 4.0', layout: L.quad },
  { file: 'TrueHD 7.1.mp4', label: 'Dolby TrueHD 7.1', layout: L['7.1'] },
];

const SLOTS = 8;
const urlOf = (t) => `/media/formats/${encodeURIComponent(t.file)}`;
const HEARD_DB = -50;

export function formatTestPanel(app) {
  const eng = app.engine;
  let run = null; // the clip playing now
  let queue = []; // Play all: the clips still to go
  let seq = 0; // bumped by every start and stop, so a start still waiting on the network gives up when overtaken

  const rows = FORMAT_TESTS.map((t) => {
    const cells = Array.from({ length: SLOTS }, (_, i) => h('span', { class: `fmt-cell${i < t.layout.length ? '' : ' x'}` }, t.layout[i] || '·'));
    const status = h('span', { class: 'fmt-status muted' }, 'not run');
    // the playing row's button stops (Play all too); any other row's button plays that clip instead
    const btn = h('button', { class: 'btn small', onclick: () => (run && run.row === row ? stopAll() : (queue = [], start(row))) }, icon('play'), 'Play');
    const row = { t, cells, status, btn };
    return row;
  });

  const setStatus = (row, text, cls = '') => {
    row.status.className = `fmt-status ${cls}`;
    row.status.textContent = text;
  };

  function stop() {
    seq++;
    if (!run) return;
    const r = run;
    run = null;
    cancelAnimationFrame(r.raf);
    clearTimeout(r.timer);
    r.el.onended = r.el.onerror = r.el.onplaying = null;
    r.el.pause();
    for (const n of r.nodes) {
      try { n.disconnect(); } catch { /* already */ }
    }
    r.el.removeAttribute('src');
    r.el.load();
    r.row.btn.replaceChildren(icon('play'), 'Play');
    r.row.cells.forEach((c) => { c.style.background = ''; });
  }

  // decoded channel i (in the file's layout) -> [[output channel, gain]]
  function targets(role) {
    if (eng.channels >= 6) {
      if (role === 'BC') return [[eng.channelOf('SL'), 0.707], [eng.channelOf('SR'), 0.707]];
      return [[eng.channelOf(role), 1]];
    }
    if (['FL', 'SL', 'BL'].includes(role)) return [[0, 1]];
    if (['FR', 'SR', 'BR'].includes(role)) return [[1, 1]];
    return [[0, 0.707], [1, 0.707]];
  }

  // stop everything (the clip and the rest of Play all), marking the clip that was playing as stopped
  function stopAll() {
    const row = run && run.row;
    queue = [];
    stop();
    if (row) setStatus(row, 'stopped', 'muted');
    drawPlayAll();
  }

  async function start(row) {
    if (!eng.ready) return toast('Click Enter first.', 'warn');
    stop();
    const my = (row.pending = seq);
    if (app.music.playing) app.music.pause();
    const url = urlOf(row.t);
    setStatus(row, 'loading…', 'muted');
    drawPlayAll();
    let ok = false;
    try {
      ok = (await fetch(url, { method: 'HEAD', cache: 'no-store' })).ok;
    } catch { /* offline: reported as missing */ }
    if (my !== seq) { // something else started, or the test was stopped, while this waited
      if (row.pending === my) setStatus(row, 'not run', 'muted');
      return;
    }
    if (!ok) return finish(row, 'file missing (media/formats)', 'warn');
    const ctx = eng.ctx;
    const el = new Audio();
    el.preload = 'auto';
    const nodes = [];
    const keep = (n) => (nodes.push(n), n);
    const src = keep(ctx.createMediaElementSource(el));
    const split = keep(ctx.createChannelSplitter(SLOTS)); // discrete: decoded channel i -> output i, the rest silent
    src.connect(split);
    const merge = keep(ctx.createChannelMerger(eng.channels));
    merge.connect(eng.musicGain);
    const meters = [];
    for (let i = 0; i < SLOTS; i++) {
      const a = keep(ctx.createAnalyser());
      a.fftSize = 1024;
      split.connect(a, i);
      meters.push(a);
      const role = row.t.layout[i];
      if (!role) continue;
      for (const [ch, gain] of targets(role)) {
        if (ch < 0) continue;
        const g = keep(ctx.createGain());
        g.gain.value = gain;
        split.connect(g, i);
        g.connect(merge, 0, ch);
      }
    }
    const heard = new Set();
    const buf = new Float32Array(1024);
    const r = (run = { row, el, nodes, raf: 0, timer: 0 });
    row.btn.replaceChildren(icon('pause'), 'Stop');
    drawPlayAll();
    const tick = () => {
      meters.forEach((a, i) => {
        a.getFloatTimeDomainData(buf);
        let s = 0;
        for (let k = 0; k < buf.length; k++) s += buf[k] * buf[k];
        const db = 10 * Math.log10(s / buf.length + 1e-12);
        if (db > HEARD_DB) heard.add(i);
        const v = Math.max(0, Math.min(1, (db + 60) / 45));
        row.cells[i].style.background = v > 0.02 ? `rgba(245, 184, 74, ${0.15 + 0.85 * v})` : '';
        row.cells[i].classList.toggle('heard', heard.has(i));
      });
      r.raf = requestAnimationFrame(tick);
    };
    el.onplaying = () => { clearTimeout(r.timer); setStatus(row, 'playing', 'muted'); };
    el.onerror = () => { stop(); finish(row, 'can’t decode here', 'bad'); };
    el.onended = () => {
      stop();
      const names = [...heard].sort((a, b) => a - b).map((i) => row.t.layout[i] || `ch${i + 1}?`);
      const extra = [...heard].some((i) => i >= row.t.layout.length);
      const ok = !extra && heard.size === row.t.layout.length;
      finish(row, `decoded · ${heard.size} ch: ${names.join(' ')}`, ok ? 'ok' : 'warn');
    };
    r.timer = setTimeout(() => { if (run === r && el.paused) { stop(); finish(row, 'didn’t start', 'bad'); } }, 8000);
    el.src = url;
    el.play().catch(() => { /* onerror reports it */ });
    r.raf = requestAnimationFrame(tick);
  }

  function finish(row, text, cls) {
    setStatus(row, text, cls);
    const next = queue.shift();
    if (next) start(next);
    else drawPlayAll();
  }

  const playAll = h('button', { class: 'btn', onclick: () => {
    if (run || queue.length) return stopAll();
    if (!eng.ready) return toast('Click Enter first.', 'warn');
    queue = rows.slice(1);
    start(rows[0]);
  } });
  const drawPlayAll = () => playAll.replaceChildren(...(run || queue.length ? [icon('pause'), 'Stop'] : [icon('play'), 'Play all']));
  drawPlayAll();

  const list = h('div', { class: 'fmt-list' }, rows.map((r) => [h('span', { class: 'fmt-label' }, r.t.label), h('span', { class: 'fmt-cells' }, r.cells), r.status, r.btn]));
  const body = h('div', {}, h('div', { class: 'row' }, playAll), list);
  const panel = h('div', { class: 'panel wide' },
    h('h3', {}, 'Format test'),
    h('div', { class: 'help' }, 'Plays a short channel-ID clip in each format through the speakers. A voice names each speaker as it plays; the boxes are the channels this browser decoded, lit as they sound. Listen for each name coming from the right speaker, and look for boxes that never light, or ones past the end that do (a channel in the wrong place). Every browser should decode FLAC, PCM and AAC; Dolby and DTS depend on the browser and the computer.'),
    body);
  // without the clips (they're test files kept out of the repo), one line instead of a list of "missing"
  fetch(urlOf(FORMAT_TESTS[0]), { method: 'HEAD', cache: 'no-store' }).then((r) => r.ok, () => false).then((ok) => {
    if (!ok) body.replaceChildren(h('div', { class: 'help' }, 'The test clips aren’t installed here: they go in ', h('code', {}, 'media/formats'), '.'));
  });
  return { panel, stop: () => { queue = []; stop(); } };
}
