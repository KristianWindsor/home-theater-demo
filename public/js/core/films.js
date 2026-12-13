// Film titles organize shelves. Each item on a shelf plays its own scene file.
const shelfOrder = new Map([['The Dark Knight', -1], ['Iron Man 2', 1]]);

export function films(items) {
  const groups = new Map();
  for (const item of items) {
    if (item.category !== 'movies' || !item.film) continue;
    const { title, year } = item.film;
    const key = JSON.stringify([title, year]);
    if (!groups.has(key)) groups.set(key, { title, year, scenes: [] });
    groups.get(key).scenes.push(item);
  }
  for (const group of groups.values()) {
    // The library's filename order breaks ties and orders scenes without a source time.
    group.scenes.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  }
  return [...groups.values()].sort((a, b) => (shelfOrder.get(a.title) || 0) - (shelfOrder.get(b.title) || 0));
}
