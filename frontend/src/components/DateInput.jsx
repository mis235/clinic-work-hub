import { useEffect, useState } from "react";

export const dmy = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || "") ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
export const parseDmy = (t) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t || ""); if (!m) return "";
  const d = new Date(`${m[3]}-${m[2]}-${m[1]}T00:00:00Z`);
  return d.getUTCDate() === Number(m[1]) && d.getUTCMonth() + 1 === Number(m[2]) ? `${m[3]}-${m[2]}-${m[1]}` : "";
};
/** Shows any ISO date (2026-12-05, or a time stamp starting with a date) as 05/12/2026. */
export const fmtDate = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? dmy(v.slice(0, 10)) : v || "");

/** A date box that always reads dd/mm/yyyy, on any phone or computer. Works like a normal date box: value is 2026-12-05 and onChange gets e.target.value in that form. */
export default function DateInput({ value, onChange, min, max, className, style, required, disabled, placeholder = "dd/mm/yyyy", ...rest }) {
  const [t, setT] = useState(dmy(value));
  useEffect(() => { if ((value || "") !== parseDmy(t)) setT(dmy(value)); }, [value]);
  const iso = parseDmy(t);
  const bad = (t && !iso) || (iso && ((min && iso < min) || (max && iso > max)));
  return <input {...rest} className={className} inputMode="numeric" placeholder={placeholder} maxLength={10} value={t} required={required} disabled={disabled}
    style={{ ...(style || {}), ...(bad ? { borderColor: "var(--red, #d33)" } : {}) }}
    onChange={(e) => {
      let v = e.target.value.replace(/[^\d/]/g, "");
      if (/^\d{2}$|^\d{2}\/\d{2}$/.test(v) && v.length > t.length) v += "/";
      setT(v);
      const n = parseDmy(v);
      if (n && ((min && n < min) || (max && n > max))) return;
      onChange?.({ target: { value: n } });
    }} />;
}
