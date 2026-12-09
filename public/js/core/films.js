// Films and their clips. A clip is a scene cut out of a film as its own file (its catalog entry names the film:
// "film", and where it starts in it: "at"). The Movies page, a film's details and Play all show a film's scenes and
// its clips together, in film order, whether or not the film itself is in the library.

const base = (f) => String(f).split('/').pop();

/**
 * The movies as films, in library order: [{ key, title, year, film, clips, parts }]. film is the whole film's item
 * (null when only clips of it are here). parts are what its row shows, in film order: { item, scene, i } for one of
 * the film's scenes (item is the film), { item, clip: true } for a clip (item is the clip).
 */
export function films(items) {
  const byKey = new Map();
  const out = [];
  for (const item of items) {
    if (item.category !== 'movies') continue;
    const key = base(item.film ? item.film.key : item.file);
    let g = byKey.get(key);
    if (!g) {
      g = { key, title: '', year: null, film: null, clips: [], parts: [] };
      byKey.set(key, g);
      out.push(g);
    }
    if (item.film) {
      g.clips.push(item);
      if (!g.film) Object.assign(g, { title: item.film.title, year: item.film.year });
    } else {
      Object.assign(g, { film: item, title: item.title, year: item.year });
    }
  }
  for (const g of out) {
    const parts = [];
    if (g.film) (g.film.scenes || []).forEach((s, i) => { if (s.start !== null) parts.push({ item: g.film, scene: s, i, at: s.start }); });
    for (const c of g.clips) parts.push({ item: c, clip: true, at: c.at ?? Infinity });
    g.parts = parts.sort((a, b) => a.at - b.at);
  }
  return out;
}

/** The film an item belongs to (the film itself, or a clip of it). */
export function filmOf(items, item) {
  const is = (i) => i && i.id === item.id;
  return films(items).find((g) => is(g.film) || g.clips.some(is)) || null;
}

/** The title to show for what's playing: a clip shows its film's. */
export const filmTitle = (item) => (item.film && item.film.title) || item.title;
