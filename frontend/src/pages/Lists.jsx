import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, apiFetch } from '../api'
import { useFeedback } from '../feedbackContext'
import { errorText, formatRange } from '../format'

const KINDS = ['hotel', 'checkin', 'guide']

/* The three printed lists of a stay: open one to see and print it (the
   browser's "Save as PDF" makes the PDF), or download it as Excel. Both come
   from the same table on the server. */
export function ListsCard({ stayId, t, waiting }) {
  const { notify } = useFeedback()
  const [open, setOpen] = useState(null)

  async function download(kind) {
    try {
      const response = await apiFetch(`/stays/${stayId}/lists/${kind}/excel`)
      if (!response.ok) throw Object.assign(new Error('download'), { status: response.status })
      const name = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') || '')?.[1]
        ?? `rooming_${kind}.xlsx`
      const url = URL.createObjectURL(await response.blob())
      const link = Object.assign(document.createElement('a'), { href: url, download: name })
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (err) {
      notify(errorText(err, t), 'error')
    }
  }

  return (
    <section className="card" aria-labelledby="lists-title">
      <h2 id="lists-title">{t.lists}</h2>
      {waiting > 0 && <p className="notice warn">{t.listsWaiting.replace('{n}', waiting)}</p>}
      <ul className="list-kinds">
        {KINDS.map((kind) => (
          <li key={kind}>
            <div>
              <strong>{t[`list_${kind}`]}</strong>
              <p className="muted small">{t[`list_${kind}_hint`]}</p>
            </div>
            <div className="list-actions">
              <button type="button" className="btn primary" onClick={() => setOpen(kind)}>{t.viewPrint}</button>
              <button type="button" className="btn" onClick={() => download(kind)}>Excel</button>
            </div>
          </li>
        ))}
      </ul>
      {open && <PrintView stayId={stayId} kind={open} t={t} onClose={() => setOpen(null)} />}
    </section>
  )
}

/* A full-page sheet over the app; when printing only the sheet is printed. */
function PrintView({ stayId, kind, t, onClose }) {
  const [sheet, setSheet] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    api(`/stays/${stayId}/lists/${kind}`)
      .then((data) => { if (!cancelled) setSheet(data) })
      .catch((err) => { if (!cancelled) setError(errorText(err, t)) })
    return () => { cancelled = true }
  }, [stayId, kind, t])

  useEffect(() => {
    document.body.classList.add('printing')
    const onKey = (event) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.classList.remove('printing')
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const english = kind !== 'guide'

  return createPortal(
    <div className="print-view" lang={english ? 'en' : 'bg'}>
      <div className="print-toolbar" lang={document.documentElement.lang}>
        <button type="button" className="btn ghost" onClick={onClose}>← {t.back}</button>
        <button type="button" className="btn primary" onClick={() => window.print()} disabled={!sheet}>{t.print}</button>
      </div>
      {error && <p className="notice error" role="alert">{error}</p>}
      {!sheet && !error && <p className="muted">{t.loading}</p>}
      {sheet && (
        <article className="print-sheet">
          <header>
            <p className="print-brand">Enev Group</p>
            <h1>{sheet.title}</h1>
            <p>
              {english ? 'Group' : 'Група'}: <b>{sheet.group}</b> · {english ? 'Check-in / out' : 'Настаняване / напускане'}:{' '}
              <b>{formatRange(sheet.check_in, sheet.check_out)}</b>
            </p>
            <p>{sheet.summary}</p>
          </header>
          <div className="print-table" role="region" aria-labelledby="print-caption" tabIndex={0}>
            <table>
              <caption id="print-caption" className="visually-hidden">{sheet.title}</caption>
              <thead>
                <tr>{sheet.columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr>
              </thead>
              <tbody>
                {sheet.rows.map((row, i) => (
                  <tr key={i} className={`${row.first ? 'first' : ''} row-${row.group}`}>
                    {row.cells.map((cell, j) => <td key={j}>{cell}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {english && (
            <p className="print-totals">
              <b>Total:</b> {Object.entries(sheet.totals).filter(([, n]) => n).map(([type, n]) => `${type} ${n}`).join(' · ')}
            </p>
          )}
        </article>
      )}
    </div>,
    document.body,
  )
}
