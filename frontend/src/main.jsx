import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './app.css'
import App from './App.jsx'
import Guide from './pages/Guide.jsx'

// Makes the app installable and quick to open (built app only;
// during development it would hide fresh changes)
if ('serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js')
  } else {
    // A worker left over from trying the built app would serve old files
    navigator.serviceWorker.getRegistrations().then((all) => all.forEach((reg) => reg.unregister()))
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {/* /g#token: the guide's screen, opened from the office's link */}
    {location.pathname === '/g' ? <Guide /> : <App />}
  </StrictMode>,
)
