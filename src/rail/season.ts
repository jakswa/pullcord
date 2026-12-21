// Seasonal decoration window, evaluated in Atlanta time.
//
// HOLIDAY_THEME=on|off overrides the calendar (handy for previewing in July,
// or switching the lights off without a deploy of code changes).

const TZ = "America/New_York";

function atlantaMonthDay(d: Date): { month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "numeric", day: "numeric" }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { month: get("month"), day: get("day") };
}

// Dec 1 through Jan 1, inclusive.
export function isHolidaySeason(now: Date = new Date()): boolean {
  const o = (process.env.HOLIDAY_THEME || "").toLowerCase();
  if (o === "on") return true;
  if (o === "off") return false;
  const { month, day } = atlantaMonthDay(now);
  return month === 12 || (month === 1 && day === 1);
}
