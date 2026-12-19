import { createContext, useContext } from 'react'

export const FeedbackContext = createContext(null)

/* notify(message, type?)   -> short message in the corner ('success' | 'error')
   confirm({ title, message, confirmLabel?, cancelLabel?, danger? }) -> Promise<boolean>
   choose({ title, message, choices: [{ value, label, className? }] }) -> Promise<value | null> */
export function useFeedback() {
  const value = useContext(FeedbackContext)
  if (!value) throw new Error('useFeedback must be used inside <FeedbackProvider>')
  return value
}
