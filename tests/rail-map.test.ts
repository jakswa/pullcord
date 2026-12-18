import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { __resetForTests, fetchArrivals } from '../src/rail/api';
import {
  MAP_LINE_ORDER,
  MAP_LINE_SEGMENTS,
  MAP_STATIONS,
  MAP_WORLD,
  canonicalStationKey,
  deriveMapTrains,
  stationLineKeys,
} from '../src/views/pages/rail/map-data';
import {
  LINE_COLORS,
  LINE_STATIONS,
  STATION_ORDER,
} from '../src/views/pages/rail/data';
import { stationSlug } from '../src/rail/api';

function arrival(over: Partial<import('../src/rail/api').RailArrival> = {}) {
  return {
    station: 'MIDTOWN STATION',
    line: 'RED' as const,
    destination: 'AIRPORT STATION',
    direction: 'S',
    waitSeconds: 60,
    waitTime: '1 min',
    trainId: '411',
    nextArr: '',
    isRealtime: true,
    eventTime: '',
    ...over,
  };
}

const realFetch = globalThis.fetch;
let rawRows: unknown[] = [];
function mockApi(rows: unknown[]) {
  rawRows = rows;
}
function rawRow(station: string, line = 'RED', dir = 'S', dest = 'Airport', secs = '60', trainId = '408') {
  return {
    STATION: station, LINE: line, DESTINATION: dest, DIRECTION: dir,
    WAITING_SECONDS: secs, WAITING_TIME: '', TRAIN_ID: trainId,
    NEXT_ARR: '', IS_REALTIME: 'true', EVENT_TIME: '',
  };
}
async function seedRoute() {
  __resetForTests();
  globalThis.fetch = (() => Promise.resolve(new Response(JSON.stringify(rawRows)))) as unknown as typeof fetch;
  await fetchArrivals();
}

beforeEach(() => {
  __resetForTests();
  rawRows = [];
  globalThis.fetch = (() => Promise.resolve(new Response(JSON.stringify(rawRows)))) as unknown as typeof fetch;
});
afterEach(() => {
  __resetForTests();
  globalThis.fetch = realFetch;
});

describe('rail map topology', () => {
  test('all 38 canonical stations appear exactly once with valid slugs/coords/labels', () => {
    expect(MAP_STATIONS.length).toBe(38);
    expect(new Set(MAP_STATIONS.map((s) => s.slug)).size).toBe(38);
    expect(new Set(MAP_STATIONS.map((s) => s.key)).size).toBe(38);
    const expectedKeys = STATION_ORDER.map((s) => canonicalStationKey(s));
    for (const key of expectedKeys) {
      expect(MAP_STATIONS.some((s) => s.key === key)).toBe(true);
    }
    for (const s of MAP_STATIONS) {
      expect(s.slug).toBe(stationSlug(s.key));
      expect(s.name.length).toBeGreaterThan(0);
      expect(Number.isFinite(s.x) && Number.isFinite(s.y)).toBe(true);
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(MAP_WORLD.width);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeLessThanOrEqual(MAP_WORLD.height);
      expect(Number.isFinite(s.label.dx) && Number.isFinite(s.label.dy)).toBe(true);
      expect(s.lines.length).toBeGreaterThan(0);
      for (const line of s.lines) expect(MAP_LINE_ORDER).toContain(line);
    }
  });

  test('each line references valid stations and segment geometry is finite', () => {
    for (const line of MAP_LINE_ORDER) {
      const keys = stationLineKeys(line);
      expect(keys).toEqual(LINE_STATIONS[line].map((n) => canonicalStationKey(n)));
      const segments = MAP_LINE_SEGMENTS.filter((s) => s.line === line);
      expect(segments.length).toBe(keys.length - 1);
      expect(segments.every((s) => s.color === LINE_COLORS[line as keyof typeof LINE_COLORS])).toBe(true);
      for (const seg of segments) {
        for (const n of [seg.x1, seg.y1, seg.x2, seg.y2]) expect(Number.isFinite(n)).toBe(true);
        expect(Number.isFinite(seg.x1) && Number.isFinite(seg.y1)).toBe(true);
      }
    }
  });

  test('shared trunks are offset for both line colors', () => {
    const shared = MAP_LINE_SEGMENTS.filter((s) => s.shared);
    expect(shared.length).toBeGreaterThan(0);
    // Red/Gold share Airport→Lindbergh (13 edges); Blue/Green share Ashby→Edgewood (7 edges).
    expect(shared.filter((s) => s.line === 'RED').length).toBe(13);
    expect(shared.filter((s) => s.line === 'GOLD').length).toBe(13);
    expect(shared.filter((s) => s.line === 'BLUE').length).toBe(7);
    expect(shared.filter((s) => s.line === 'GREEN').length).toBe(7);
    // A shared segment's two lines are drawn on offset endpoints, not identical paths.
    const red = shared.find((s) => s.line === 'RED')!;
    const gold = shared.find((s) => s.line === 'GOLD')!;
    expect(red.d === gold.d).toBe(false);
  });

  test('post-#105 station aliases resolve to canonical Omni Dome', () => {
    for (const alias of ['GWCC/CNN CENTER STATION', 'GWCC CNN CENTER STATION', 'SEC DISTRICT STATION', 'OMNI DOME STATION']) {
      expect(canonicalStationKey(alias)).toBe('OMNI DOME');
    }
    const omni = MAP_STATIONS.find((s) => s.key === 'OMNI DOME')!;
    expect(omni.slug).toBe('omni-dome');
    expect(omni.lines).toEqual(['BLUE', 'GREEN']);
  });
});

describe('rail map train derivation', () => {
  test('derives a finite interpolated marker for a current trip, filtering next-trip rows', () => {
    const trains = deriveMapTrains([
      arrival({ station: 'COLLEGE PARK STATION', direction: 'S', destination: 'Airport', waitSeconds: 60, trainId: '408' }),
      arrival({ station: 'AIRPORT STATION', direction: 'S', destination: 'Airport', waitSeconds: 240, trainId: '408' }),
      // Next trip after turnaround — must be ignored.
      arrival({ station: 'EAST POINT STATION', direction: 'N', destination: 'North Springs', waitSeconds: 900, trainId: '408' }),
    ]);
    expect(trains.length).toBe(1);
    const t = trains[0];
    expect(t.trainId).toBe('408');
    expect(t.line).toBe('RED');
    expect(t.nextStationSlug).toBe('college-park');
    expect(t.direction).toBe('S');
    expect(t.fallback).toBe(false);
    expect(t.x).toBeGreaterThan(0);
    expect(t.x).toBeLessThan(MAP_WORLD.width);
    expect(t.y).toBeGreaterThan(0);
    expect(t.y).toBeLessThan(MAP_WORLD.height);
  });

  test('falls back to next-station node with offset when direction/segment is ambiguous', () => {
    const trains = deriveMapTrains([
      arrival({ station: 'MIDTOWN STATION', direction: '', destination: '', waitSeconds: 90, trainId: '500' }),
    ]);
    const t = trains[0];
    expect(t.fallback).toBe(true);
    expect(t.nextStationSlug).toBe('midtown');
    expect(Number.isFinite(t.x) && Number.isFinite(t.y)).toBe(true);
  });

  test('direction glyph fallback still locates the upstream adjacent segment', () => {
    const trains = deriveMapTrains([
      arrival({ station: 'MIDTOWN STATION', direction: 'N', destination: 'North Springs', waitSeconds: 90, trainId: '501' }),
    ]);
    const t = trains[0];
    expect(t.fallback).toBe(false);
    expect(t.direction).toBe('N');
    expect(t.nextStationSlug).toBe('midtown');
  });

  test('skips scheduled, unknown-station, unknown-line, and mismatched line rows', () => {
    const trains = deriveMapTrains([
      arrival({ trainId: '1', isRealtime: false }),
      arrival({ trainId: '2', station: 'NOWHERE STATION' }),
      arrival({ trainId: '3', line: 'PURPLE' as any }),
      arrival({ trainId: '4', station: 'DORAVILLE STATION', line: 'RED' }),
    ]);
    expect(trains).toEqual([]);
  });

  test('fans out colliding trains deterministically', () => {
    const trains = deriveMapTrains([
      arrival({ trainId: '601', station: 'MIDTOWN STATION', direction: '' }),
      arrival({ trainId: '602', station: 'MIDTOWN STATION', direction: '' }),
    ]);
    expect(trains.length).toBe(2);
    const d = Math.hypot(trains[0].x - trains[1].x, trains[0].y - trains[1].y);
    expect(d).toBeGreaterThanOrEqual(28);
    expect(JSON.stringify(deriveMapTrains([
      arrival({ trainId: '601', station: 'MIDTOWN STATION', direction: '' }),
      arrival({ trainId: '602', station: 'MIDTOWN STATION', direction: '' }),
    ]))).toBe(JSON.stringify(trains));
  });

  test('aliases resolve train station rows to the canonical map station', () => {
    const trains = deriveMapTrains([
      arrival({ station: 'GWCC/CNN CENTER STATION', line: 'BLUE', direction: 'E', destination: 'Indian Creek', trainId: '701' }),
    ]);
    expect(trains.length).toBe(1);
    expect(trains[0].nextStationSlug).toBe('omni-dome');
    expect(trains[0].line).toBe('BLUE');
  });
});

describe('rail map routes and SSR', () => {
  test('GET /rail/map renders full map, station links, controls hidden, and no external assets', async () => {
    mockApi([
      rawRow('MIDTOWN STATION', 'RED', 'S', 'Airport', '40', '411'),
      rawRow('NORTH AVE STATION', 'RED', 'S', 'Airport', '240', '411'),
      rawRow('FIVE POINTS STATION', 'RED', 'S', 'Airport', '420', '411'),
    ]);
    await seedRoute();
    const { default: app } = await import('../src/routes/rail');
    const res = await app.request('/rail/map');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const html = await res.text();
    expect(html).toContain('id="rail-map"');
    expect(html).toContain('id="rail-map-svg"');
    expect(html).toContain('data-station="five-points"');
    expect(html).toContain('href="/rail/five-points"');
    expect(html).toContain('five points station');
    expect(html).toContain('data-train-id="411"');
    expect(html).toContain('href="/rail/train/411"');
    expect(html).toContain('id="rail-map-controls" hidden');
    expect(html).toContain('rail map');
    expect(html).not.toContain('<footer');
    expect(html).not.toContain('<script src=');
    expect(html).not.toContain('leaflet');
    expect(html).not.toContain('openfreemap');
  });

  test('station deep link focuses/highlights the station; bad slug shows notice', async () => {
    await seedRoute();
    const { default: app } = await import('../src/routes/rail');
    const ok = await (await app.request('/rail/map?station=five-points')).text();
    expect(ok).toContain('data-focus-station="five-points"');
    expect(ok).toContain('rail-map-station is-target');
    expect(ok).not.toContain('station not found on map');

    const bad = await (await app.request('/rail/map?station=bad-slug')).text();
    expect(bad).not.toContain('data-focus-station=');
    expect(bad).toContain('station not found on map');
  });

  test('train deep link highlights active train; missing train shows notice', async () => {
    mockApi([
      rawRow('MIDTOWN STATION', 'RED', 'S', 'Airport', '40', '411'),
      rawRow('NORTH AVE STATION', 'RED', 'S', 'Airport', '240', '411'),
    ]);
    await seedRoute();
    const { default: app } = await import('../src/routes/rail');
    const ok = await (await app.request('/rail/map?train=411')).text();
    expect(ok).toContain('data-focus-train="411"');
    expect(ok).toContain('rail-map-train is-target');
    expect(ok).toMatch(/<div class="rail-map-notice"[^>]* hidden/);
    expect(ok.match(/<span id="rail-map-notice-text">([^<]*)<\/span>/)?.[1]).toBe('');

    const missing = await (await app.request('/rail/map?train=999')).text();
    expect(missing).not.toContain('data-focus-train=');
    expect(missing).not.toMatch(/<div class="rail-map-notice"[^>]* hidden/);
    expect(missing.match(/<span id="rail-map-notice-text">([^<]*)<\/span>/)?.[1]).toBe(
      "train 999 isn&#39;t on the map right now",
    );
  });

  test('GET /rail/map?partial=1 returns marker fragment with no-store/data-age headers', async () => {
    mockApi([
      rawRow('MIDTOWN STATION', 'RED', 'S', 'Airport', '40', '411'),
      rawRow('NORTH AVE STATION', 'RED', 'S', 'Airport', '240', '411'),
    ]);
    await seedRoute();
    const { default: app } = await import('../src/routes/rail');
    const res = await app.request('/rail/map?partial=1&focusTrain=411');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('X-Data-Ts')).toBeTruthy();
    expect(res.headers.get('X-Data-Age')).toBeTruthy();
    const html = await res.text();
    expect(html).toContain('data-train-id="411"');
    expect(html).toContain('href="/rail/train/411"');
    expect(html).toContain('rail-map-train is-target');
    expect(html).not.toContain('<svg');
    expect(html).not.toContain('<html');
  });

  test('landing CTA sits after nearby and before all stations; station/train pages expose map links', async () => {
    await seedRoute();
    const { default: app } = await import('../src/routes/rail');

    const landing = await (await app.request('/rail')).text();
    const nearby = landing.indexOf('id="rail-nearby-sect"');
    const cta = landing.indexOf('class="rail-map-cta"');
    const all = landing.indexOf('all stations');
    expect(nearby).toBeGreaterThan(-1);
    expect(cta).toBeGreaterThan(nearby);
    expect(all).toBeGreaterThan(cta);
    expect(landing).toContain('href="/rail/map"');
    expect(landing).toContain('live rail map');
    expect(landing).not.toContain('all stations · live trains');
    expect(landing).toContain('rail-map-cta-art" aria-hidden="true"');
    // CTA lives outside the polled #rail-data source list.
    expect(cta).toBeLessThan(landing.indexOf('id="rail-data"'));

    const station = await (await app.request('/rail/five-points')).text();
    expect(station).toContain('rail-actionrow');
    expect(station).toContain('href="/rail/map?station=five-points"');
    expect(station).toContain('see rail map');

    const train = await (await app.request('/rail/train/411')).text();
    expect(train).toContain('href="/rail/map?train=411"');
    expect(train).toContain('show on map');
  });

  test('API outage still renders the static map and empty marker fragment', async () => {
    __resetForTests();
    globalThis.fetch = (() => Promise.resolve(new Response('upstream down', { status: 503 }))) as unknown as typeof fetch;
    const { default: app } = await import('../src/routes/rail');
    const res = await app.request('/rail/map');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('MARTA&#39;s real-time rail API is currently unreachable');
    expect(html).toContain('data-station="five-points"');
    const markerGroup = html.match(/<g class="rail-map-trains" id="rail-map-trains">([\s\S]*?)<\/g>/);
    expect(markerGroup?.[1].trim()).toBe('');

    const partial = await app.request('/rail/map?partial=1');
    expect(partial.status).toBe(200);
    const fragment = await partial.text();
    expect(fragment).not.toContain('<a');
  });

  test('station partial keeps map button when direction filter/arrivals are absent', async () => {
    mockApi([]);
    await seedRoute();
    const { default: app } = await import('../src/routes/rail');
    const partial = await (await app.request('/rail/five-points?partial=1')).text();
    expect(partial).toContain('href="/rail/map?station=five-points"');
    expect(partial).toContain('see rail map');
  });
});
