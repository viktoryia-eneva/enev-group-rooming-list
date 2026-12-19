import { useState } from 'react'
import { apiFetch, setAccessToken } from '../api'
import { translations } from '../translations'

function Login({ onLogin, language, onChangeLanguage }) {
  const t = translations[language]
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function handleLogin(event) {
    event.preventDefault()
    setError('')
    setLoading(true)
    try {
      const response = await apiFetch('/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      if (!response.ok) {
        if (response.status === 401) throw new Error(t.wrongPassword)
        if (response.status === 429) {
          const seconds = Number(response.headers.get('Retry-After')) || 900
          throw new Error(t.tooManyAttempts.replace('{minutes}', Math.ceil(seconds / 60)))
        }
        throw new Error(t.loginError)
      }
      const data = await response.json()
      setAccessToken(data.access_token)
      setPassword('')
      onLogin()
    } catch (err) {
      // The server does not answer: usually the backend is not running
      setError(err instanceof TypeError ? t.serverUnavailable : err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={handleLogin}>
        <button type="button" className="btn ghost login-language" onClick={onChangeLanguage}>
          {language === 'bg' ? 'EN' : 'BG'}
        </button>
        <img src="/icons/icon-192.png" alt="" width="128" height="128" />
        <h1>Enev Rooming</h1>
        <p className="muted">{t.appTagline}</p>

        <label htmlFor="password">{t.password}</label>
        <input
          id="password"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          required
        />
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={loading}>
          {loading ? t.loggingIn : t.login}
        </button>
        <p className="muted small">{t.samePassword}</p>
      </form>
    </div>
  )
}

export default Login
