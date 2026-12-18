// Report periods: either the last N days (?days=N) or custom dates (?from=YYYY-MM-DD&to=YYYY-MM-DD).
// Dates are Indian calendar days and both ends are included. "prev" is the same number of days just before.
import { HttpError } from "./auth.js";

const RE = /^\d{4}-\d{2}-\d{2}$/;
const ymd = d => d.toISOString().slice(0, 10);
export const todayIST = () => ymd(new Date(Date.now() + 330 * 6e4));
export const addDays = (s, n) => { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
const realDate = s => RE.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z")) && ymd(new Date(s + "T00:00:00Z")) === s;
const span = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5) + 1;

/**
 * @param q        request query
 * @param presets  allowed values for ?days (any value from 1 to max when omitted)
 * @param def      days when nothing valid is given
 * @param max      longest custom range, in days
 * @returns {{ days, from, to, prevFrom, prevTo, custom }}
 */
export function period(q = {}, { presets, def = 30, max = 730 } = {}) {
  const today = todayIST();
  let from, to, custom = false;
  if (q.from || q.to) {
    from = String(q.from || ""); to = String(q.to || "");
    if (!realDate(from) || !realDate(to)) throw new HttpError(400, "Pick both a start and an end date.");
    if (from > to) throw new HttpError(400, "The start date is after the end date.");
    if (from > today) throw new HttpError(400, "The start date is in the future.");
    if (to > today) to = today;
    if (span(from, to) > max) throw new HttpError(400, `Pick a range of ${max} days or less.`);
    custom = true;
  } else {
    const n = Number(q.days);
    const days = presets ? (presets.includes(n) ? n : def) : (Number.isInteger(n) && n >= 1 ? Math.min(n, max) : def);
    to = today; from = addDays(today, -(days - 1));
  }
  const days = span(from, to);
  return { days, from, to, prevFrom: addDays(from, -days), prevTo: addDays(from, -1), custom };
}
