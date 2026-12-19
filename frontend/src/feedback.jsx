/* Messages and questions in the app's own style, instead of the browser's
   grey alert() / confirm(). Use them through useFeedback() from ./feedbackContext.
   Same as Enev Group Management.

   Built on the native <dialog> element: the browser makes the page behind it
   inert, keeps focus inside, closes it with Esc or the back gesture and returns
   focus to the button that opened it. Messages wait while a dialog is open. */

import { useCallback, useEffect, useRef, useState } from 'react'
import { translations } from './translations'
import { FeedbackContext } from './feedbackContext'

let nextId = 1

export function FeedbackProvider({ language, children }) {
  const t = translations[language]
  const [toasts, setToasts] = useState([])
  const [request, setRequest] = useState(null)
  const dialogRef = useRef(null)
  const resolveRef = useRef(null)
  const queuedRef = useRef([])

  const dismiss = useCallback((id) => {
    setToasts((list) => list.filter((toast) => toast.id !== id))
  }, [])

  const showToast = useCallback((message, type) => {
    const id = nextId++
    // The same message is not shown twice, and at most three stay on screen
    setToasts((list) => [...list.filter((toast) => toast.message !== message), { id, message, type }].slice(-3))
  }, [])

  const notify = useCallback((message, type = 'success') => {
    if (dialogRef.current?.open) queuedRef.current.push([message, type])
    else showToast(message, type)
  }, [showToast])

  const ask = useCallback((options) => new Promise((resolve) => {
    resolveRef.current = resolve
    setRequest(options)
  }), [])

  const choose = useCallback((options) => ask(options), [ask])

  const confirm = useCallback(async ({ confirmLabel, cancelLabel, danger, ...rest }) => {
    const answer = await ask({
      ...rest,
      choices: [
        { value: 'yes', label: confirmLabel ?? t.dialogConfirm, className: danger ? 'btn danger' : 'btn primary' },
        // For risky actions the safe button gets the focus
        { value: 'no', label: cancelLabel ?? t.cancel, className: 'btn', autoFocus: danger },
      ],
    })
    return answer === 'yes'
  }, [ask, t])

  useEffect(() => {
    const dialog = dialogRef.current
    if (request && dialog && !dialog.open) {
      dialog.showModal()
      dialog.querySelector('[data-autofocus]')?.focus()
    }
  }, [request])

  function finish(value) {
    const resolve = resolveRef.current
    resolveRef.current = null
    dialogRef.current?.close()
    setRequest(null)
    resolve?.(value)
    for (const [message, type] of queuedRef.current.splice(0)) showToast(message, type)
  }

  return (
    <FeedbackContext.Provider value={{ notify, confirm, choose }}>
      {children}

      <dialog
        ref={dialogRef}
        className="app-dialog"
        aria-labelledby="app-dialog-title"
        onCancel={(event) => {
          event.preventDefault()
          finish(null)
        }}
      >
        {request && (
          <>
            <h1 id="app-dialog-title">{request.title}</h1>
            {request.message && <p className="app-dialog-message">{request.message}</p>}
            <div className="dialog-actions">
              {request.choices.map((choice) => (
                <button
                  key={choice.value}
                  type="button"
                  className={choice.className ?? 'btn'}
                  data-autofocus={choice.autoFocus ? '' : undefined}
                  onClick={() => finish(choice.value)}
                >
                  {choice.label}
                </button>
              ))}
            </div>
          </>
        )}
      </dialog>

      <div className="toast-region" role="region" aria-label={t.notifications} aria-live="polite">
        {toasts.map((toast) => (
          <Toast key={toast.id} toast={toast} onClose={dismiss} closeLabel={t.close} />
        ))}
      </div>
    </FeedbackContext.Provider>
  )
}

function Toast({ toast, onClose, closeLabel }) {
  const ref = useRef(null)
  const isError = toast.type === 'error'
  const { id } = toast

  // Confirmations disappear after a few seconds, but not while the mouse or
  // keyboard focus is on them. Errors stay until they are closed.
  useEffect(() => {
    if (isError) return
    const element = ref.current
    let timer
    const start = () => { timer = setTimeout(() => onClose(id), 5000) }
    const stop = () => clearTimeout(timer)
    start()
    element.addEventListener('mouseenter', stop)
    element.addEventListener('mouseleave', start)
    element.addEventListener('focusin', stop)
    element.addEventListener('focusout', start)
    return () => {
      stop()
      element.removeEventListener('mouseenter', stop)
      element.removeEventListener('mouseleave', start)
      element.removeEventListener('focusin', stop)
      element.removeEventListener('focusout', start)
    }
  }, [isError, id, onClose])

  return (
    <div ref={ref} className={`toast ${isError ? 'toast-error' : 'toast-success'}`} role={isError ? 'alert' : undefined}>
      <span className="toast-icon" aria-hidden="true">{isError ? '!' : '✓'}</span>
      <p>{toast.message}</p>
      <button type="button" className="toast-close" aria-label={closeLabel} onClick={() => onClose(id)}>×</button>
    </div>
  )
}
