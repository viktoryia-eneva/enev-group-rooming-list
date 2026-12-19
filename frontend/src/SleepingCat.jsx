/* The lobby cat: curled up asleep once everyone has a bed. Decorative only. */
export function SleepingCat() {
  return (
    <svg className="sleeping-cat" viewBox="0 0 48 28" aria-hidden="true" focusable="false">
      <path d="M6 24c-2-8 4-15 14-15 6 0 10 2 13 5l3-6 3 7c3 2 4 5 3 9z" fill="currentColor" />
      <path d="M6 24c4 2 30 2 36 0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M8 22c-4 0-6-3-4-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M33 18q2 1.5 4 0" fill="none" stroke="var(--card)" strokeWidth="1.3" strokeLinecap="round" />
      <text x="40" y="7" fontSize="7" fill="currentColor" className="zz">z</text>
      <text x="44" y="3" fontSize="5" fill="currentColor" className="zz">z</text>
    </svg>
  )
}
