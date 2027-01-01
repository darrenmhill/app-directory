/** What the admin can list. */
export const SHOWS = { all: "Everyone", running: "Trials running", trials: "Every trial", licensed: "Licensed", ended: "Ended" } as const;
export type Show = keyof typeof SHOWS;
export const asShow = (x: unknown): Show => (typeof x === "string" && Object.hasOwn(SHOWS, x) ? (x as Show) : "all");

interface Facts { licence: { isActive: boolean } | null; trialEndsAt: Date | string | null }

/** With a licence that runs, a computer isn't in its trial any more, even if that had days left. */
export function userState(u: Facts, now: number): "Licensed" | "Trial" | "Licence ended" | "Trial ended" {
  if (u.licence?.isActive) return "Licensed";
  if (u.trialEndsAt && new Date(u.trialEndsAt).getTime() > now) return "Trial";
  return u.licence ? "Licence ended" : "Trial ended";
}

export function isShown(u: Facts, show: Show, now: number): boolean {
  const state = userState(u, now);
  switch (show) {
    case "all": return true;
    case "running": return state === "Trial";
    case "trials": return u.trialEndsAt !== null;
    case "licensed": return state === "Licensed";
    case "ended": return state.endsWith("ended");
  }
}

/** "2 days 3 hours left", and in the last hour its minutes. */
export function timeLeft(end: Date | string, now: number): string {
  const minutes = Math.ceil((new Date(end).getTime() - now) / 60_000);
  if (minutes <= 0) return "over";
  const some = (n: number, unit: string) => (n ? `${n} ${unit}${n === 1 ? "" : "s"}` : ""), hours = Math.floor(minutes / 60);
  return `${hours ? [some(Math.floor(hours / 24), "day"), some(hours % 24, "hour")].filter(Boolean).join(" ") : some(minutes, "minute")} left`;
}
