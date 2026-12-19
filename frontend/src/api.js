/* The only place that calls the rooming API (adds the login token). */

const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8002'

let accessToken = null
let onExpired = null

export function setAccessToken(token) {
  accessToken = token
}

/* Called when the server says the login is no longer valid. */
export function onLoginExpired(callback) {
  onExpired = callback
}

export class ApiError extends Error {
  constructor(status, detail) {
    super(typeof detail === 'string' ? detail : 'Request failed')
    this.status = status
    this.detail = detail
  }
}

export async function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers || {})
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`)
  return fetch(`${API_URL}${path}`, { ...options, headers })
}

/* JSON in, JSON out; throws ApiError with the server's message. */
export async function api(path, { method = 'GET', body } = {}) {
  const response = await apiFetch(path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (response.status === 401 && accessToken) onExpired?.()
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new ApiError(response.status, data?.detail)
  return data
}

/* The guide's screen: no login, the link's own token instead. */
export async function guideApi(token, path, { method = 'GET', body } = {}) {
  const headers = { 'X-Guide-Token': token }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(`${API_URL}${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new ApiError(response.status, data?.detail)
  return data
}
