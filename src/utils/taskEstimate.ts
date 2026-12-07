/**
 * A task estimate typed in the Time tracking overview, as whole minutes.
 *
 * Reads the same shapes as the timer's duration field — "1:30", "1h 30m", "45m", "1.5h", and a bare
 * number as hours ("2" = 2 h) — but without the timer's 24-hour cap, because an estimate of a few
 * days' work ("40h") is normal. Empty text clears the estimate (null); anything unreadable is
 * undefined, so the caller keeps the old value.
 */
export const parseEstimateMinutes = (text: string): number | null | undefined => {
  const raw = text.trim().toLowerCase().replace(/\s+/g, "").replace(",", ".");
  if (!raw) return null;
  let minutes: number | null = null;
  let m: RegExpMatchArray | null;
  if ((m = raw.match(/^(\d{1,4}):([0-5]?\d)$/))) {
    minutes = Number(m[1]) * 60 + Number(m[2]);
  } else if ((m = raw.match(/^(?:(\d+(?:\.\d+)?)h(?:ours?|rs?|od(?:ín|iny|ina)?|ó(?:ra)?)?)?(?:(\d+(?:\.\d+)?)m(?:in(?:út|uta|uty|utes?|s)?)?)?$/)) && (m[1] || m[2])) {
    minutes = Number(m[1] ?? "0") * 60 + Number(m[2] ?? "0");
  } else if ((m = raw.match(/^(\d+(?:\.\d+)?)$/))) {
    minutes = Number(m[1]) * 60;
  }
  if (minutes === null || !Number.isFinite(minutes)) return undefined;
  const rounded = Math.round(minutes);
  if (rounded <= 0) return null;
  return rounded <= 9999 * 60 ? rounded : undefined;
};

/** The estimate as the overview shows and edits it: "1:30", or "" for none. */
export const formatEstimateMinutes = (minutes: number | null | undefined): string => {
  if (!minutes || minutes <= 0) return "";
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
};
