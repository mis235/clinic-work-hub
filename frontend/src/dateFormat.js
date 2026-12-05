// Every date in the app reads dd/mm/yyyy. Calls that ask for a day + month (like "5 Dec") are written as 05/12/2026 instead;
// month names alone ("December 2026") and plain weekdays stay as they are.
const orig = Date.prototype.toLocaleDateString;
Date.prototype.toLocaleDateString = function (loc, opts) {
  if (opts && opts.day && opts.month && !opts.hour) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: opts.timeZone }).formatToParts(this).map((x) => [x.type, x.value]));
    const wk = opts.weekday ? new Intl.DateTimeFormat("en-GB", { weekday: opts.weekday === "long" ? "long" : "short", timeZone: opts.timeZone }).format(this) + ", " : "";
    return `${wk}${p.day}/${p.month}/${p.year}`;
  }
  return orig.call(this, loc, opts);
};
