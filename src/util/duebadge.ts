function localDateString(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function daysBetweenIsoDates(fromIso: string, toIso: string): number {
  const from = Date.parse(fromIso + "T00:00:00Z");
  const to = Date.parse(toIso + "T00:00:00Z");
  return Math.round((to - from) / (24 * 60 * 60 * 1000));
}

export interface DueBadge {
  text: string;
  overdue: boolean;
}

export function dueBadge(
  dueDate: string,
  now: Date = new Date(),
): DueBadge {
  const today = localDateString(now);
  const dayDiff = daysBetweenIsoDates(today, dueDate);
  if (dayDiff === 0) {
    const endOfDay = new Date(now);
    endOfDay.setHours(23, 59, 59, 999);
    const msLeft = endOfDay.getTime() - now.getTime();
    const hoursLeft = Math.max(0, Math.ceil(msLeft / (60 * 60 * 1000)));
    return { text: `${hoursLeft}h`, overdue: false };
  }
  return { text: `${dayDiff}d`, overdue: dayDiff < 0 };
}
