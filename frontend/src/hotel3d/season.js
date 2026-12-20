/* The season of a stay, from its check-in month. Kept apart from the 3D
   code so the page can name the season without loading three.js. */
export function seasonOf(isoDate) {
  const month = Number(String(isoDate || '').slice(5, 7))
  if (!month) return null
  if (month === 12 || month <= 2) return 'winter'
  if (month <= 5) return 'spring'
  if (month <= 8) return 'summer'
  return 'autumn'
}
