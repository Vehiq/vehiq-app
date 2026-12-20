// Paczka 17A B3: 24h time picker (HH:MM) — the native <input type="time"> shows AM/PM in some browsers.
const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, "0"));

export function TimeInput24({ value, onChange, testId }) {
  const [h = "08", m = "00"] = String(value || "08:00").split(":");
  const mins = MINUTES.includes(m) ? MINUTES : [...MINUTES, m].sort();
  const sel = "vehiq-input py-1 px-1.5 text-sm w-auto";
  return (
    <span className="inline-flex items-center gap-0.5" data-testid={testId}>
      <select value={h} onChange={(e) => onChange(`${e.target.value}:${m}`)} className={sel} data-testid={`${testId}-h`}>
        {HOURS.map((x) => <option key={x} value={x}>{x}</option>)}
      </select>:
      <select value={m} onChange={(e) => onChange(`${h}:${e.target.value}`)} className={sel} data-testid={`${testId}-m`}>
        {mins.map((x) => <option key={x} value={x}>{x}</option>)}
      </select>
    </span>
  );
}
