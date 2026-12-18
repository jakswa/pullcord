// Rail map topology + schematic layout. Hand-authored coordinates in a fixed
// SVG world, independent of lat/lon. Station keys are normalizeStation()-style
// uppercase names without a " STATION" suffix.
import type { RailArrival } from "../../../rail/api.js";
import { stationSlug } from "../../../rail/api.js";
import {
  LINE_COLORS,
  LINE_ORDER,
  LINE_STATIONS,
  STATION_ORDER,
  currentTripArrivals,
  normalizeStation,
} from "./data.js";

export const MAP_WORLD = { width: 1960, height: 2300 };
export const MAP_LINE_ORDER = LINE_ORDER;
const SHARED_SEGMENT_OFFSET = 10;

export type MapLabelAnchor = "start" | "middle" | "end";

export interface MapStation {
  key: string;
  name: string;
  slug: string;
  lines: string[];
  x: number;
  y: number;
  label: {
    dx: number;
    dy: number;
    anchor: MapLabelAnchor;
    lines?: string[];
    size?: number;
  };
  transfer: boolean;
}

export interface MapLineSegment {
  line: string;
  color: string;
  d: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  shared: boolean;
}

export interface RailMapTrain {
  trainId: string;
  line: string;
  x: number;
  y: number;
  nextStationSlug: string;
  direction: string;
  fallback: boolean;
}

// Post-#105 payload aliases for stations whose feed naming drifted from the
// canonical STATION_ORDER table. Keep every variant resolving to Omni Dome.
export const STATION_ALIASES: Record<string, string> = {
  "GWCC/CNN CENTER": "OMNI DOME",
  "GWCC CNN CENTER": "OMNI DOME",
  "CNN CENTER": "OMNI DOME",
  "SEC DISTRICT": "OMNI DOME",
};

const DISPLAY_NAMES: Record<string, string> = {
  AIRPORT: "Airport",
  "ARTS CENTER": "Arts Center",
  ASHBY: "Ashby",
  AVONDALE: "Avondale",
  BANKHEAD: "Bankhead",
  BROOKHAVEN: "Brookhaven",
  BUCKHEAD: "Buckhead",
  CHAMBLEE: "Chamblee",
  "CIVIC CENTER": "Civic Center",
  "COLLEGE PARK": "College Park",
  DECATUR: "Decatur",
  DORAVILLE: "Doraville",
  DUNWOODY: "Dunwoody",
  "EAST LAKE": "East Lake",
  "EAST POINT": "East Point",
  "EDGEWOOD CANDLER PARK": "Edgewood Candler Park",
  "FIVE POINTS": "Five Points",
  GARNETT: "Garnett",
  "GEORGIA STATE": "Georgia State",
  "HAMILTON E HOLMES": "Hamilton E Holmes",
  "INDIAN CREEK": "Indian Creek",
  "INMAN PARK": "Inman Park",
  KENSINGTON: "Kensington",
  "KING MEMORIAL": "King Memorial",
  LAKEWOOD: "Lakewood",
  LENOX: "Lenox",
  LINDBERGH: "Lindbergh",
  "MEDICAL CENTER": "Medical Center",
  MIDTOWN: "Midtown",
  "NORTH AVE": "North Ave",
  "NORTH SPRINGS": "North Springs",
  "OAKLAND CITY": "Oakland City",
  "OMNI DOME": "Omni Dome",
  "PEACHTREE CENTER": "Peachtree Center",
  "SANDY SPRINGS": "Sandy Springs",
  "VINE CITY": "Vine City",
  "WEST END": "West End",
  "WEST LAKE": "West Lake",
};

type Layout = {
  x: number;
  y: number;
  dx: number;
  dy: number;
  anchor: MapLabelAnchor;
  lines?: string[];
  size?: number;
};

const LAYOUT: Record<string, Layout> = {
  // Shared Red/Gold south trunk (vertical): Airport → Five Points
  AIRPORT: { x: 760, y: 2076, dx: 24, dy: 8, anchor: "start", size: 30 },
  "COLLEGE PARK": { x: 760, y: 1964, dx: 24, dy: 8, anchor: "start", size: 30 },
  "EAST POINT": { x: 760, y: 1852, dx: 24, dy: 8, anchor: "start", size: 30 },
  LAKEWOOD: { x: 760, y: 1740, dx: 24, dy: 8, anchor: "start", size: 30 },
  "OAKLAND CITY": { x: 760, y: 1628, dx: 24, dy: 8, anchor: "start", size: 30 },
  "WEST END": { x: 760, y: 1516, dx: 24, dy: 8, anchor: "start", size: 30 },
  GARNETT: { x: 760, y: 1404, dx: 24, dy: 8, anchor: "start", size: 30 },

  // Central vertical trunk (Five Points → Lindbergh)
  "FIVE POINTS": { x: 760, y: 1292, dx: 0, dy: -26, anchor: "middle", size: 28 },
  "PEACHTREE CENTER": { x: 760, y: 1180, dx: 26, dy: 8, anchor: "start", lines: ["peachtree", "center"], size: 30 },
  "CIVIC CENTER": { x: 760, y: 1068, dx: 26, dy: 8, anchor: "start", size: 30 },
  "NORTH AVE": { x: 760, y: 956, dx: 26, dy: 8, anchor: "start", size: 30 },
  MIDTOWN: { x: 760, y: 844, dx: 26, dy: 8, anchor: "start", size: 30 },
  "ARTS CENTER": { x: 760, y: 732, dx: 26, dy: 8, anchor: "start", size: 30 },
  LINDBERGH: { x: 760, y: 620, dx: -22, dy: 8, anchor: "end", size: 30 },

  // Red branch straight north of Lindbergh
  BUCKHEAD: { x: 760, y: 508, dx: -22, dy: 6, anchor: "end", size: 30 },
  "MEDICAL CENTER": { x: 760, y: 396, dx: -22, dy: 6, anchor: "end", size: 30 },
  DUNWOODY: { x: 760, y: 284, dx: -22, dy: 6, anchor: "end", size: 30 },
  "SANDY SPRINGS": { x: 760, y: 172, dx: -22, dy: 6, anchor: "end", size: 30 },
  "NORTH SPRINGS": { x: 760, y: 60, dx: -22, dy: 6, anchor: "end", size: 30 },

  // Gold branch: straight 45° diagonal from Lindbergh through Doraville
  LENOX: { x: 850, y: 530, dx: 20, dy: 34, anchor: "start", size: 30 },
  BROOKHAVEN: { x: 940, y: 440, dx: 20, dy: 34, anchor: "start", size: 30 },
  CHAMBLEE: { x: 1030, y: 350, dx: 20, dy: 34, anchor: "start", size: 30 },
  DORAVILLE: { x: 1120, y: 260, dx: 20, dy: 34, anchor: "start", size: 30 },

  // Shared Blue/Green west trunk (horizontal, tight spacing)
  "HAMILTON E HOLMES": { x: 200, y: 1292, dx: 0, dy: 38, anchor: "middle", lines: ["hamilton e", "holmes"], size: 26 },
  "WEST LAKE": { x: 312, y: 1292, dx: 0, dy: -18, anchor: "middle", size: 28 },
  ASHBY: { x: 424, y: 1292, dx: 0, dy: 40, anchor: "middle", size: 28 },
  "VINE CITY": { x: 536, y: 1292, dx: 0, dy: -18, anchor: "middle", size: 28 },
  "OMNI DOME": { x: 648, y: 1292, dx: 0, dy: 40, anchor: "middle", size: 28 },

  // Blue east of Five Points (horizontal, tight spacing)
  "GEORGIA STATE": { x: 872, y: 1292, dx: 0, dy: 40, anchor: "middle", size: 28 },
  "KING MEMORIAL": { x: 984, y: 1292, dx: 0, dy: -18, anchor: "middle", size: 28 },
  "INMAN PARK": { x: 1096, y: 1292, dx: 0, dy: 40, anchor: "middle", size: 28 },
  "EDGEWOOD CANDLER PARK": { x: 1208, y: 1292, dx: 0, dy: -52, anchor: "middle", lines: ["edgewood", "candler park"], size: 26 },
  "EAST LAKE": { x: 1320, y: 1292, dx: 0, dy: 40, anchor: "middle", size: 28 },
  DECATUR: { x: 1432, y: 1292, dx: 0, dy: -18, anchor: "middle", size: 28 },
  AVONDALE: { x: 1544, y: 1292, dx: 0, dy: 40, anchor: "middle", size: 28 },
  KENSINGTON: { x: 1656, y: 1292, dx: 0, dy: -18, anchor: "middle", size: 28 },
  "INDIAN CREEK": { x: 1768, y: 1292, dx: 0, dy: 40, anchor: "middle", size: 28 },

  // Green branch keeps its diagonal toward Bankhead (over West Lake)
  BANKHEAD: { x: 312, y: 1090, dx: 16, dy: -14, anchor: "start", size: 30 },
};

export function canonicalStationKey(name: string): string {
  const norm = normalizeStation(name);
  return STATION_ALIASES[norm] ?? norm;
}

function buildStations(): MapStation[] {
  const linesByKey = new Map<string, Set<string>>();
  for (const line of MAP_LINE_ORDER) {
    for (const raw of LINE_STATIONS[line] || []) {
      const key = canonicalStationKey(raw);
      const set = linesByKey.get(key) || new Set<string>();
      set.add(line);
      linesByKey.set(key, set);
    }
  }

  const stations: MapStation[] = STATION_ORDER.map((raw) => {
    const key = canonicalStationKey(raw);
    const layout = LAYOUT[key];
    const name = DISPLAY_NAMES[key];
    if (!layout || !name) {
      throw new Error(`rail map layout missing station: ${raw}`);
    }
    const lines = MAP_LINE_ORDER.filter((l) => linesByKey.get(key)?.has(l));
    return {
      key,
      name,
      slug: stationSlug(key),
      lines,
      x: layout.x,
      y: layout.y,
      label: {
        dx: layout.dx,
        dy: layout.dy,
        anchor: layout.anchor,
        lines: layout.lines,
        size: layout.size,
      },
      transfer: key === "FIVE POINTS" || key === "LINDBERGH" || key === "ASHBY",
    };
  });

  // Guard against duplicate/missing canonical entries at module load.
  const unique = new Set(stations.map((s) => s.slug));
  if (stations.length !== 38 || unique.size !== stations.length) {
    throw new Error("rail map station table must contain 38 unique stations");
  }
  return stations;
}

export const MAP_STATIONS: MapStation[] = buildStations();

export const MAP_STATION_BY_KEY = new Map(MAP_STATIONS.map((s) => [s.key, s]));
export const MAP_STATION_BY_SLUG = new Map(MAP_STATIONS.map((s) => [s.slug, s]));

// Initial camera fits the vertical North Springs→Airport extent; the Blue/Green
// horizontal line intentionally overflows horizontally (pan/zoom to explore).
export const MAP_FIT_BOUNDS = (() => {
  const minStationY = Math.min(...MAP_STATIONS.map((s) => s.y));
  const maxStationY = Math.max(...MAP_STATIONS.map((s) => s.y));
  const fivePoints = MAP_STATION_BY_KEY.get("FIVE POINTS")!;
  return {
    minY: Math.max(0, minStationY - 40),
    maxY: Math.min(MAP_WORLD.height, maxStationY + 150),
    centerX: fivePoints.x,
  };
})();

// Landing-page CTA thumbnail crop: center on the Five Points hub, positioned
// slightly right of the thumbnail center so the copy stays clear on the left.
export const MAP_THUMB_VIEWBOX = (() => {
  const fivePoints = MAP_STATION_BY_KEY.get("FIVE POINTS")!;
  const width = 1500;
  const height = 900;
  return {
    x: fivePoints.x - width * 0.62,
    y: fivePoints.y - height / 2 - 85,
    width,
    height,
  };
})();

export function getMapStation(slug: string): MapStation | undefined {
  return MAP_STATION_BY_SLUG.get(slug);
}

export function stationLineKeys(line: string): string[] {
  return (LINE_STATIONS[line] || []).map((name) => canonicalStationKey(name));
}

function pairId(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function buildLineSegments(): MapLineSegment[] {
  const keysByLine: Record<string, string[]> = {};
  for (const line of MAP_LINE_ORDER) {
    keysByLine[line] = stationLineKeys(line);
  }

  // Count which lines share each consecutive station pair.
  const linesOnPair = new Map<string, string[]>();
  for (const line of MAP_LINE_ORDER) {
    const keys = keysByLine[line];
    for (let i = 0; i < keys.length - 1; i++) {
      const id = pairId(keys[i], keys[i + 1]);
      const list = linesOnPair.get(id) || [];
      if (!list.includes(line)) list.push(line);
      linesOnPair.set(id, list);
    }
  }

  const segments: MapLineSegment[] = [];
  for (const line of MAP_LINE_ORDER) {
    const keys = keysByLine[line];
    for (let i = 0; i < keys.length - 1; i++) {
      const from = MAP_STATION_BY_KEY.get(keys[i]);
      const to = MAP_STATION_BY_KEY.get(keys[i + 1]);
      if (!from || !to) continue;
      const id = pairId(keys[i], keys[i + 1]);
      const sharing = linesOnPair.get(id) || [line];
      const shared = sharing.length > 1;
      let x1 = from.x;
      let y1 = from.y;
      let x2 = to.x;
      let y2 = to.y;
      if (shared) {
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        const idx = sharing.indexOf(line);
        const shift = (idx - (sharing.length - 1) / 2) * SHARED_SEGMENT_OFFSET;
        x1 += nx * shift;
        y1 += ny * shift;
        x2 += nx * shift;
        y2 += ny * shift;
      }
      segments.push({
        line,
        color: LINE_COLORS[line as keyof typeof LINE_COLORS] || "#666",
        d: `M${x1.toFixed(2)} ${y1.toFixed(2)}L${x2.toFixed(2)} ${y2.toFixed(2)}`,
        x1,
        y1,
        x2,
        y2,
        shared,
      });
    }
  }
  return segments;
}

export const MAP_LINE_SEGMENTS: MapLineSegment[] = buildLineSegments();

const MIN_MARKER_SEPARATION = 28;

// Derive approximate train marker positions from the shared arrivals snapshot.
// Same trip grouping as the train timeline; no separate MARTA fetch/endpoint.
export function deriveMapTrains(arrivals: RailArrival[]): RailMapTrain[] {
  const byTrain = new Map<string, RailArrival[]>();
  for (const a of arrivals) {
    if (!a || !a.isRealtime || !a.trainId) continue;
    const line = String(a.line || "").toUpperCase();
    if (!LINE_STATIONS[line]) continue;
    const key = canonicalStationKey(a.station || "");
    if (!MAP_STATION_BY_KEY.has(key)) continue;
    if (!stationLineKeys(line).includes(key)) continue;
    const list = byTrain.get(a.trainId) || [];
    list.push(a);
    byTrain.set(a.trainId, list);
  }

  const trains: RailMapTrain[] = [];
  const trainIds = [...byTrain.keys()].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );

  for (const trainId of trainIds) {
    const rows = byTrain.get(trainId) || [];
    const current = currentTripArrivals(rows, trainId)
      .filter((a) => {
        const key = canonicalStationKey(a.station);
        return MAP_STATION_BY_KEY.has(key) && stationLineKeys(a.line).includes(key);
      })
      .sort((a, b) => a.waitSeconds - b.waitSeconds);
    if (current.length === 0) continue;

    const next = current[0];
    const line = next.line;
    const nextKey = canonicalStationKey(next.station);
    const nextStation = MAP_STATION_BY_KEY.get(nextKey);
    const lineKeys = stationLineKeys(line);
    const nextIdx = lineKeys.indexOf(nextKey);
    if (!nextStation || nextIdx < 0) continue;

    // Travel direction: following stop order first, direction glyph fallback.
    const after = current.find((a) => canonicalStationKey(a.station) !== nextKey);
    let step = 0;
    if (after) {
      const afterIdx = lineKeys.indexOf(canonicalStationKey(after.station));
      if (afterIdx >= 0 && afterIdx !== nextIdx) {
        step = afterIdx > nextIdx ? 1 : -1;
      }
    }
    if (step === 0) {
      const dir = String(next.direction || "").toUpperCase();
      step = dir === "N" || dir === "E" ? 1 : dir === "S" || dir === "W" ? -1 : 0;
    }

    let direction = String(next.direction || "").toUpperCase();
    if (!["N", "S", "E", "W"].includes(direction)) {
      const vertical = line === "RED" || line === "GOLD";
      if (step > 0) direction = vertical ? "N" : "E";
      else if (step < 0) direction = vertical ? "S" : "W";
    }

    const prevIdx = nextIdx - step;
    const prevStation = step !== 0 && prevIdx >= 0 && prevIdx < lineKeys.length
      ? MAP_STATION_BY_KEY.get(lineKeys[prevIdx])
      : undefined;

    let x = nextStation.x;
    let y = nextStation.y;
    let fallback = true;

    if (prevStation) {
      const segTime =
        after && after.waitSeconds > next.waitSeconds
          ? after.waitSeconds - next.waitSeconds
          : 180;
      const rawProgress = 1 - Math.max(0, next.waitSeconds) / Math.max(1, segTime);
      const progress = Math.min(0.9, Math.max(0.1, rawProgress));
      x = prevStation.x + (nextStation.x - prevStation.x) * progress;
      y = prevStation.y + (nextStation.y - prevStation.y) * progress;
      fallback = false;
    } else {
      // Ambiguous/incomplete segment: anchor near the next station node, offset
      // away from its label so both remain readable/tappable.
      if (nextStation.label.dy < 0) {
        x += 24;
        y += 24;
      } else if (nextStation.label.anchor === "end") {
        x += 24;
        y -= 18;
      } else {
        x -= 24;
        y -= 20;
      }
    }

    trains.push({
      trainId,
      line,
      x: Math.max(20, Math.min(MAP_WORLD.width - 20, x)),
      y: Math.max(20, Math.min(MAP_WORLD.height - 20, y)),
      nextStationSlug: nextStation.slug,
      direction,
      fallback,
    });
  }

  // Deterministic collision fan-out for trains sharing a node/segment.
  for (let i = 0; i < trains.length; i++) {
    const t = trains[i];
    let collisions = 0;
    for (let j = 0; j < i; j++) {
      const o = trains[j];
      if (Math.hypot(t.x - o.x, t.y - o.y) < MIN_MARKER_SEPARATION) {
        collisions++;
      }
    }
    if (collisions > 0) {
      const angle = ((collisions * 1.3) % 2) * Math.PI;
      const shift = (MIN_MARKER_SEPARATION + 6) * collisions;
      t.x = Math.max(20, Math.min(MAP_WORLD.width - 20, t.x + Math.cos(angle) * shift));
      t.y = Math.max(20, Math.min(MAP_WORLD.height - 20, t.y + Math.sin(angle) * shift));
    }
  }

  return trains;
}
