/** AAAA-MM-DD que existe en el calendario (2026-02-30 no). */
export const isRealDate = (text: string) => {
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
};
