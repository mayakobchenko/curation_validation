const BASE = ''

async function request(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  })
  if (res.status === 401) {
    // after a log out the page waits for the curator to log in again instead of sending the browser to the login at once
    if (!sessionStorage.getItem('loggedOut')) window.location.href = '/auth/login'
    throw new Error('Not logged in')
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(body.detail || `Request failed: ${res.status}`)
  }
  return res.json()
}

export const api = {
  me: () => request('/auth/me'),
  logout: () => request('/auth/logout', { method: 'POST' }),

  listRuns: () => request('/api/validations'),
  startRun: (payload) => request('/api/validations', { method: 'POST', body: JSON.stringify(payload) }),
  getRun: (id) => request(`/api/validations/${id}`),
  updateRun: (id, payload) => request(`/api/validations/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  refreshSources: (id) => request(`/api/validations/${id}/refresh-sources`, { method: 'POST' }),
  llmReview: (id, model) => request(`/api/validations/${id}/llm-review`, { method: 'POST', body: JSON.stringify({ model: model || null }) }),
  llmReviewStatus: (id) => request(`/api/validations/${id}/llm-review`),
  llmInfo: () => request('/api/llm'),
  deleteRun: (id) => request(`/api/validations/${id}`, { method: 'DELETE' }),
  reopenRun: (id) => request(`/api/validations/${id}/reopen`, { method: 'POST' }),
  submitRun: (id) => request(`/api/validations/${id}/submit`, { method: 'POST' }),

  descriptorFileUrl: (id) => `/api/validations/${id}/descriptor-file`,
  exportDocxUrl: (id) => `/api/validations/${id}/export.docx`,
  exportPdfUrl: (id) => `/api/validations/${id}/export.pdf`,
}
