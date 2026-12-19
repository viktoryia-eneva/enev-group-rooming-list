import { useEffect, useState } from 'react'
import { onLoginExpired, setAccessToken } from './api'
import { FeedbackProvider } from './feedback'
import { translations } from './translations'
import Login from './pages/Login'
import Trips from './pages/Trips'
import TripPage from './pages/TripPage'

function App() {
  const [language, setLanguage] = useState(() => (localStorage.getItem('enev-language') === 'en' ? 'en' : 'bg'))
  const [isAuthenticated, setIsAuthenticated] = useState(false)
  const [tripId, setTripId] = useState(null)
  const t = translations[language]

  useEffect(() => {
    document.documentElement.lang = language
  }, [language])

  useEffect(() => {
    onLoginExpired(() => {
      setAccessToken(null)
      setIsAuthenticated(false)
    })
  }, [])

  function changeLanguage() {
    setLanguage((previous) => {
      const next = previous === 'bg' ? 'en' : 'bg'
      localStorage.setItem('enev-language', next)
      return next
    })
  }

  function logout() {
    setAccessToken(null)
    setIsAuthenticated(false)
    setTripId(null)
  }

  if (!isAuthenticated) {
    return <Login onLogin={() => setIsAuthenticated(true)} language={language} onChangeLanguage={changeLanguage} />
  }

  return (
    <FeedbackProvider language={language}>
      <header className="topbar">
        <button type="button" className="brand" onClick={() => setTripId(null)}>
          <img src="/icons/logo-96.png" alt="" width="32" height="32" />
          Enev Rooming
        </button>
        <div className="topbar-actions">
          <button type="button" className="btn ghost" onClick={changeLanguage}>
            {language === 'bg' ? 'EN' : 'BG'}
          </button>
          <button type="button" className="btn ghost" onClick={logout}>{t.logout}</button>
        </div>
      </header>

      <main className="page">
        {tripId === null
          ? <Trips language={language} onOpen={setTripId} />
          : <TripPage key={tripId} tripId={tripId} language={language} onBack={() => setTripId(null)} />}
      </main>
    </FeedbackProvider>
  )
}

export default App
