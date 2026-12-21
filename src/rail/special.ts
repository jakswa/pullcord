// MARTA "special vehicles" — which trains are running the new CQ400 cars.
//
// MARTA's Special Vehicles page (itsmarta.com/ride/special-vehicles) is built
// from two sources, and we read the same two:
//
// 1. Rules, from MARTA's CMS: one regex per featured vehicle class, matched
//    against *car* numbers (e.g. CQ400 = cars 1001–1224) or bus numbers. These
//    change rarely (a new class, a holiday bus wrap), so we refresh them once
//    a day and fall back to the built-in CQ400 rule if the CMS is down.
// 2. Live consists, from MARTA's vehicle server: each in-service train number
//    (the same ID as TRAIN_ID in the rail arrivals feed, e.g. "103") with the
//    list of cars coupled into it. Which train number carries new cars changes
//    through the day as consists are built and swapped, so this is refreshed
//    every few minutes (see src/index.ts) rather than daily.
//
// Views only ever read the in-memory snapshot (isNewTrain / newTrainCars), so
// a slow or failing MARTA endpoint never delays a page.

const RULES_URL = "https://itsmarta.com/ride/graphql";
const VEHICLES_URL = "https://tracker.itsmarta.com/vehserver/graphql";

const RULES_QUERY =
  "query getSpecialVehicles{allSpecialVehicle{_id vehicleRegex vehicleMode name description}}";
const VEHICLES_QUERY = "query GetVehiclePositions{vehiclePositions{vehicleId eventTime consist}}";

// MARTA's own page drops positions older than this
// (MAP_STALE_RT_INFO_EXPIRATION_MINUTES = 20). A train number that went out of
// service hours ago could be reused later today by a legacy consist, so stale
// entries must not keep it flagged.
const STALE_MS = 20 * 60_000;
const FETCH_TIMEOUT_MS = 8_000;

export interface SpecialRule {
  id: string;
  name: string;
  mode: string; // "subway" | "bus" (MARTA's vehicleMode)
  pattern: RegExp; // anchored: matches a whole car/bus number
  description: string;
}

export interface NewTrain {
  trainId: string;
  cars: string[]; // full consist, in MARTA's order
  rule: string; // rule name, e.g. "New MARTA Train"
}

// CQ400 car numbers as published by MARTA (Dec 2026). Used until the first
// successful CMS fetch, and kept if the CMS stops listing a subway rule —
// a CQ400 car is a CQ400 car, so this can't go stale in the wrong direction.
export const FALLBACK_RULES: SpecialRule[] = [
  {
    id: "builtin-cq400",
    name: "New MARTA Train",
    mode: "subway",
    pattern: anchored("(?:100[1-9]|10[1-9][0-9]|11[0-9]{2}|12[01][0-9]|122[0-4])")!,
    description: "Stadler CQ400 rail cars with open gangways, digital screens and onboard charging.",
  },
];

let rules: SpecialRule[] = FALLBACK_RULES;
let rulesTs: number | null = null;
let trains = new Map<string, NewTrain>();
let trainsTs: number | null = null;

// Wrap a CMS regex so it must match a whole vehicle number. MARTA's site tests
// it unanchored, which would let "1001" match inside a longer ID.
function anchored(src: string): RegExp | null {
  try {
    return new RegExp(`^(?:${src})$`);
  } catch {
    return null;
  }
}

function normId(id: string): string {
  return String(id).trim().replace(/^0+(?=\d)/, "");
}

async function gql(url: string, query: string): Promise<any> {
  const resp = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const body: any = await resp.json();
  if (!body || typeof body !== "object" || !body.data) {
    const msg = body?.errors?.[0]?.message;
    throw new Error(msg ? `GraphQL error: ${msg}` : "unexpected response");
  }
  return body.data;
}

export function parseRules(data: any): SpecialRule[] {
  const list = Array.isArray(data?.allSpecialVehicle) ? data.allSpecialVehicle : [];
  const out: SpecialRule[] = [];
  for (const r of list) {
    if (!r || typeof r.vehicleRegex !== "string" || typeof r.vehicleMode !== "string") continue;
    const pattern = anchored(r.vehicleRegex);
    if (!pattern) continue;
    out.push({
      id: String(r._id ?? ""),
      name: typeof r.name === "string" ? r.name : "",
      mode: r.vehicleMode,
      pattern,
      description: typeof r.description === "string" ? r.description : "",
    });
  }
  return out;
}

// Train numbers whose consist includes a car matching a subway rule, from
// positions reported within STALE_MS of `now`.
export function matchTrains(positions: any, activeRules: SpecialRule[], now: number): Map<string, NewTrain> {
  const subway = activeRules.filter((r) => r.mode === "subway");
  const out = new Map<string, NewTrain>();
  if (!Array.isArray(positions) || subway.length === 0) return out;
  for (const p of positions) {
    if (!p?.vehicleId || !Array.isArray(p.consist) || p.consist.length === 0) continue;
    const t = Date.parse(p.eventTime);
    if (!Number.isFinite(t) || now - t > STALE_MS) continue;
    const cars = p.consist.filter((c: unknown) => c != null).map((c: unknown) => String(c));
    const rule = subway.find((r) => cars.some((c: string) => r.pattern.test(c)));
    if (!rule) continue;
    const trainId = normId(p.vehicleId);
    out.set(trainId, { trainId, cars, rule: rule.name });
  }
  return out;
}

// Daily: refresh the rule list from MARTA's CMS. Keeps the previous rules on
// failure, and keeps the built-in CQ400 rule if the CMS lists no subway rule.
export async function refreshSpecialRules(): Promise<void> {
  try {
    const parsed = parseRules(await gql(RULES_URL, RULES_QUERY));
    rules = parsed.some((r) => r.mode === "subway") ? parsed : [...parsed, ...FALLBACK_RULES];
    rulesTs = Date.now();
    const names = rules.map((r) => `${r.name} (${r.mode})`).join(", ");
    console.log(`✨ Special vehicle rules: ${names || "none"}`);
  } catch (e) {
    console.warn(`✨ Special vehicle rules refresh failed: ${e instanceof Error ? e.message : e}`);
  }
}

// Every few minutes: which train numbers are carrying new cars right now.
// On failure the previous snapshot is kept until it ages past STALE_MS, so a
// short outage doesn't make every badge flicker off.
export async function refreshNewTrains(): Promise<void> {
  try {
    const data = await gql(VEHICLES_URL, VEHICLES_QUERY);
    const now = Date.now();
    const next = matchTrains(data?.vehiclePositions, rules, now);
    const changed =
      next.size !== trains.size || [...next.keys()].some((id) => !trains.has(id));
    trains = next;
    trainsTs = now;
    if (changed) {
      const ids = [...next.keys()].sort((a, b) => Number(a) - Number(b));
      console.log(`✨ New trains in service: ${ids.length ? ids.join(", ") : "none"}`);
    }
  } catch (e) {
    console.warn(`✨ New train refresh failed: ${e instanceof Error ? e.message : e}`);
    if (trainsTs !== null && Date.now() - trainsTs > STALE_MS) trains = new Map();
  }
}

export function isNewTrain(trainId: string): boolean {
  return trains.has(normId(trainId));
}

export function newTrain(trainId: string): NewTrain | null {
  return trains.get(normId(trainId)) ?? null;
}

export function newTrainIds(): string[] {
  return [...trains.keys()];
}

export function specialRules(): SpecialRule[] {
  return rules;
}

export function specialStatus(): { rulesTs: number | null; trainsTs: number | null; trains: string[] } {
  return { rulesTs, trainsTs, trains: newTrainIds() };
}

// Test hooks.
export function __setNewTrainsForTests(list: NewTrain[]): void {
  trains = new Map(list.map((t) => [normId(t.trainId), t]));
  trainsTs = Date.now();
}
export function __resetSpecialForTests(): void {
  rules = FALLBACK_RULES;
  rulesTs = null;
  trains = new Map();
  trainsTs = null;
}
