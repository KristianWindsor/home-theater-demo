// Check that scene shelves and playback URLs resolve to the same cataloged files locally and in S3.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { films } from '../public/js/core/films.js';

const root = mkdtempSync(path.join(tmpdir(), 'kw51-scenes-'));
try {
  const movies = path.join(root, 'movies');
  mkdirSync(movies);
  Object.assign(process.env, { MEDIA_DIR: root, DATA_DIR: root, CONFIG_DIR: root, MEDIA_BUCKET: '' });
  const { handle } = await import('../server/index.js');
  const { default: library } = await import('../server/library.js');
  const { idFor } = await import('../server/util.js');
  const { default: config } = await import('../server/config.js');
  const { default: bucket } = await import('../server/bucket.js');
  const first = 'Opening.mp4';
  const second = 'Finale.mp4';
  const unlisted = 'Unlisted.mp4';
  const writeJSON = (name, data) => writeFileSync(path.join(root, name), JSON.stringify(data));
  writeJSON('catalog.json', { movies: {
    [first]: { title: 'Opening', film: 'Countdown (2001).mp4', at: '1:00' },
    [second]: { title: 'Finale', film: 'Countdown', year: 2001, at: '1:15:00' },
  } });

  const cache = {};
  const objects = [];
  for (const name of [first, second, unlisted]) {
    const file = path.join(movies, name);
    writeFileSync(file, 'fixture');
    const { mtimeMs, size } = statSync(file);
    const key = `movies/${name}`;
    objects.push({ key, size, mtime: mtimeMs });
    cache[key] = { size, mtime: Math.floor(mtimeMs), probe: { duration: 30, tags: {}, video: {} } };
  }
  writeJSON('probe-cache.json', cache);

  async function request(method, url, headers = {}) {
    const result = {};
    await handle({ method, url, headers }, {
      writeHead(status, headers) { Object.assign(result, { status, headers }); },
      end() {},
    });
    return result;
  }

  for (const remote of [false, true]) {
    if (remote) {
      config.bucket = 'test-bucket';
      bucket.list = async () => objects;
      bucket.viewerUrl = (key) => 'https://example.test/' + key;
    }
    const items = await library.scan();
    assert.deepEqual(items.map((i) => i.file).sort(), [second, first]);
    const shelves = films(items);
    assert.equal(shelves.length, 1);
    assert.equal(shelves[0].title, 'Countdown');
    assert.equal(shelves[0].year, 2001);
    assert.deepEqual(shelves[0].scenes.map((s) => s.file), [first, second]);
    for (const scene of items) {
      const res = await request('HEAD', scene.url, { range: 'bytes=0-1' });
      if (remote) {
        assert.equal(res.status, 302);
        assert.equal(res.headers.Location, 'https://example.test/movies/' + scene.file);
      } else {
        assert.equal(res.status, 206);
        assert.equal(res.headers['Content-Length'], 2);
      }
    }
    assert.equal((await request('GET', '/media/movies/' + unlisted)).status, 404);
    assert.equal((await request('GET', '/api/item/' + idFor('movies/' + unlisted))).status, 404);
  }
  console.log('Scene checks passed for shelf ordering, media lookup, local ranges, and bucket redirects.');
} finally {
  rmSync(root, { recursive: true, force: true });
}
