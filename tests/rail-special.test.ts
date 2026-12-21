import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import {
  parseRules,
  matchTrains,
  refreshSpecialRules,
  refreshNewTrains,
  isNewTrain,
  newTrain,
  specialRules,
  FALLBACK_RULES,
  __setNewTrainsForTests,
  __resetSpecialForTests,
} from '../src/rail/special';
import { isHolidaySeason } from '../src/rail/season';
import { __resetForTests as resetRailApi } from '../src/rail/api';

const realFetch = globalThis.fetch;
const realWarn = console.warn;
const realLog = console.log;
const NOW = Date.parse('2026-12-21T14:38:30Z');
const realNow = Date.now;

// Trimmed from a real vehicle-server response (2026-12-21).
const positions = [
  { vehicleId: '101', eventTime: '2026-12-21T14:30:51.000Z', consist: ['278', '277', '131', '132'] },
  { vehicleId: '103', eventTime: '2026-12-21T14:38:08.000Z', consist: ['1028', '1025'] },
  { vehicleId: '106', eventTime: '2026-12-21T14:37:30.000Z', consist: ['1032', '1029'] },
  { vehicleId: '304', eventTime: '2026-12-21T14:37:34.000Z', consist: ['1021', '1024'] },
  // New cars, but last seen 38 min ago: out of service, train number may be reused.
  { vehicleId: '403', eventTime: '2026-12-21T14:00:18.000Z', consist: ['1020', '1017'] },
  // Bus: no consist.
  { vehicleId: '1604', eventTime: '2026-12-21T14:38:00.000Z', consist: null },
];

const cmsRules = {
  allSpecialVehicle: [
    { _id: 'a', vehicleRegex: '(?:1820|7044|7013)', vehicleMode: 'bus', name: 'Free Holiday Bus Rides', description: '' },
    { _id: 'b', vehicleRegex: '(?:100[1-9]|10[1-9][0-9]|11[0-9]{2}|12[01][0-9]|122[0-4])', vehicleMode: 'subway', name: 'New MARTA Train', description: '' },
  ],
};

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  __resetSpecialForTests();
  Date.now = () => NOW;
  console.warn = () => {};
  console.log = () => {};
});
afterEach(() => {
  globalThis.fetch = realFetch;
  Date.now = realNow;
  console.warn = realWarn;
  console.log = realLog;
  __resetSpecialForTests();
});

describe('special vehicle rules', () => {
  test('parses CMS rules and anchors each regex to a whole vehicle number', () => {
    const rules = parseRules(cmsRules);
    expect(rules.map((r) => r.mode)).toEqual(['bus', 'subway']);
    const cq400 = rules[1].pattern;
    expect(cq400.test('1001')).toBe(true);
    expect(cq400.test('1224')).toBe(true);
    expect(cq400.test('1225')).toBe(false);
    expect(cq400.test('1000')).toBe(false);
    expect(cq400.test('10011')).toBe(false); // would match unanchored
    expect(cq400.test('131')).toBe(false);
  });

  test('skips rules with an invalid regex or missing fields', () => {
    const rules = parseRules({ allSpecialVehicle: [
      { vehicleRegex: '(', vehicleMode: 'subway' },
      { vehicleRegex: '1' },
      null,
      { vehicleRegex: '7', vehicleMode: 'bus', name: 'ok' },
    ] });
    expect(rules.map((r) => r.name)).toEqual(['ok']);
  });

  test('refresh keeps the built-in CQ400 rule if the CMS lists no subway rule', async () => {
    globalThis.fetch = (() => json({ data: { allSpecialVehicle: [cmsRules.allSpecialVehicle[0]] } })) as unknown as typeof fetch;
    await refreshSpecialRules();
    expect(specialRules().map((r) => r.mode).sort()).toEqual(['bus', 'subway']);
  });

  test('refresh keeps previous rules when the CMS fails', async () => {
    globalThis.fetch = (() => json({ errors: [{ message: 'nope' }] })) as unknown as typeof fetch;
    await refreshSpecialRules();
    expect(specialRules()).toBe(FALLBACK_RULES);
  });
});

describe('new train matching', () => {
  test('flags train numbers whose consist has a CQ400 car, ignoring stale positions', () => {
    const m = matchTrains(positions, parseRules(cmsRules), NOW);
    expect([...m.keys()].sort()).toEqual(['103', '106', '304']);
    expect(m.get('103')!.cars).toEqual(['1028', '1025']);
  });

  test('the built-in rule alone gives the same answer', () => {
    const m = matchTrains(positions, FALLBACK_RULES, NOW);
    expect([...m.keys()].sort()).toEqual(['103', '106', '304']);
  });

  test('refreshNewTrains updates the snapshot; a failure keeps it until stale', async () => {
    globalThis.fetch = (() => json({ data: { vehiclePositions: positions } })) as unknown as typeof fetch;
    await refreshNewTrains();
    expect(isNewTrain('103')).toBe(true);
    expect(isNewTrain('0103')).toBe(true);
    expect(isNewTrain('101')).toBe(false);
    expect(newTrain('304')!.rule).toBe('New MARTA Train');

    globalThis.fetch = (() => json({}, 502)) as unknown as typeof fetch;
    Date.now = () => NOW + 10 * 60_000;
    await refreshNewTrains();
    expect(isNewTrain('103')).toBe(true);

    Date.now = () => NOW + 25 * 60_000;
    await refreshNewTrains();
    expect(isNewTrain('103')).toBe(false);
  });
});

describe('holiday season', () => {
  const at = (iso: string) => new Date(iso);
  const prev = process.env.HOLIDAY_THEME;
  afterEach(() => { if (prev === undefined) delete process.env.HOLIDAY_THEME; else process.env.HOLIDAY_THEME = prev; });

  test('runs Dec 1 through Jan 1, Atlanta time', () => {
    delete process.env.HOLIDAY_THEME;
    expect(isHolidaySeason(at('2026-11-30T12:00:00-05:00'))).toBe(false);
    expect(isHolidaySeason(at('2026-12-01T00:30:00-05:00'))).toBe(true);
    expect(isHolidaySeason(at('2027-01-01T23:30:00-05:00'))).toBe(true);
    expect(isHolidaySeason(at('2027-01-02T00:30:00-05:00'))).toBe(false);
    // 03:00Z on Dec 1 is still Nov 30 in Atlanta.
    expect(isHolidaySeason(at('2026-12-01T03:00:00Z'))).toBe(false);
  });

  test('HOLIDAY_THEME overrides the calendar', () => {
    process.env.HOLIDAY_THEME = 'on';
    expect(isHolidaySeason(at('2026-07-04T12:00:00-04:00'))).toBe(true);
    process.env.HOLIDAY_THEME = 'off';
    expect(isHolidaySeason(at('2026-12-25T12:00:00-05:00'))).toBe(false);
  });
});

describe('rail views mark new trains', () => {
  const row = (station: string, train: string, secs: string) => ({
    STATION: station, LINE: 'BLUE', DESTINATION: 'Indian Creek', DIRECTION: 'E',
    WAITING_SECONDS: secs, WAITING_TIME: '', TRAIN_ID: train,
    NEXT_ARR: '', IS_REALTIME: 'true', EVENT_TIME: '',
  });

  beforeEach(() => {
    resetRailApi();
    globalThis.fetch = (() => json([
      row('INMAN PARK STATION', '103', '240'),
      row('INMAN PARK STATION', '101', '600'),
      row('DECATUR STATION', '103', '700'),
    ])) as unknown as typeof fetch;
    __setNewTrainsForTests([{ trainId: '103', cars: ['1028', '1025'], rule: 'New MARTA Train' }]);
  });

  test('station board tags only the new train', async () => {
    const { default: app } = await import('../src/routes/rail');
    const html = await (await app.request('/rail/inman-park?partial=1')).text();
    expect(html.match(/rail-newtag/g)?.length).toBe(1);
    const tagged = html.indexOf('rail-newtag');
    expect(html.lastIndexOf('/rail/train/103', tagged)).toBeGreaterThan(html.lastIndexOf('/rail/train/101', tagged));
  });

  test('landing payload flags new arrivals for the hero cards', async () => {
    const { default: app } = await import('../src/routes/rail');
    const html = await (await app.request('/rail?partial=1')).text();
    const m = html.match(/data-slug="inman-park" data-arr="([^"]*)"/);
    expect(m).not.toBeNull();
    const data = JSON.parse(m![1].replace(/&quot;/g, '"'));
    expect(data.dirs.E[0].nw).toBe(1);
    expect(data.dirs.E[1].nw).toBeUndefined();
  });

  test('train page shows the CQ400 card with its cars', async () => {
    const { default: app } = await import('../src/routes/rail');
    const html = await (await app.request('/rail/train/103')).text();
    expect(html).toContain('new CQ400 train');
    expect(html).toContain('cars 1028 · 1025');
    const other = await (await app.request('/rail/train/101?partial=1')).text();
    expect(other).not.toContain('rail-newcard');
  });

  test('holiday lights render in season only', async () => {
    const { default: app } = await import('../src/routes/rail');
    const prev = process.env.HOLIDAY_THEME;
    process.env.HOLIDAY_THEME = 'on';
    expect(await (await app.request('/rail')).text()).toContain('rail-lights');
    process.env.HOLIDAY_THEME = 'off';
    expect(await (await app.request('/rail')).text()).not.toContain('class="rail-lights"');
    if (prev === undefined) delete process.env.HOLIDAY_THEME; else process.env.HOLIDAY_THEME = prev;
  });
});
