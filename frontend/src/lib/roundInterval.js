// Paczka 24A 2c: service intervals shown rounded — full 500 mi or full 1 000 km.
export const roundInterval = (value, unit) => {
  const step = unit === "mi" ? 500 : 1000;
  return Math.max(step, Math.round(Number(value || 0) / step) * step);
};
