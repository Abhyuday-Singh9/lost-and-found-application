// "HH:MM" quiet hours evaluated in the user's own IANA time zone. Pure, no env.
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

const toMinutes = (hhmm) => {
  const m = HHMM.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

function isValidTimeZone(tz) {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return typeof tz === 'string' && tz.length > 0;
  } catch {
    return false;
  }
}

function localMinutes(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  return get('hour') * 60 + get('minute');
}

/** True when `now` falls inside [quiet_start, quiet_end) (the window may wrap past midnight). */
function inQuietHours(now, prefs) {
  if (!prefs || !prefs.quiet_start || !prefs.quiet_end || !prefs.timezone) return false;
  const start = toMinutes(prefs.quiet_start);
  const end = toMinutes(prefs.quiet_end);
  if (start === null || end === null || start === end || !isValidTimeZone(prefs.timezone)) return false;
  const cur = localMinutes(now, prefs.timezone);
  return start < end ? cur >= start && cur < end : cur >= start || cur < end;
}

module.exports = { inQuietHours, isValidTimeZone, toMinutes };
