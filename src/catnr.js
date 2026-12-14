// NORAD catalog numbers in TLE lines.
// The five-digit range ran out on 2026-07-11: new objects get numbers from 100000 up. The TLE field has
// five characters, so those numbers are written in Alpha-5 form (A0000 = 100000 ... Z9999 = 339999;
// the letters I and O are not used). Elsewhere the app uses the plain decimal number.
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

// Catalog number from a TLE catalog field: "25544" stays "25544", "A0123" becomes "100123".
export function catnr(field) {
  const f = String(field).trim(), k = LETTERS.indexOf(f[0]);
  return k < 0 ? f : String((k + 10) * 10000 + Number(f.slice(1)));
}

// Catalog number from TLE line 1.
export const catnrOf = (line1) => catnr(line1.slice(2, 7));

// TLE catalog field for a number: five digits below 100000, Alpha-5 up to 339999, else null.
export function alpha5(n) {
  const v = Number(n);
  if (!Number.isInteger(v) || v < 0 || v > 339999) return null;
  if (v < 100000) return String(v).padStart(5, '0');
  return LETTERS[Math.floor(v / 10000) - 10] + String(v % 10000).padStart(4, '0');
}
