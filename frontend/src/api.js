const BASE = ''

async function request(path, options = {}) {
  let res
  try {
    res = await fetch(`${BASE}${path}`, {
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    })
  } catch (e) {
    // the browser got no answer at all: the connection was cut (a timeout on the way) or the server is restarting
    throw new Error('The server did not answer (the connection was cut, probably a timeout). The validation may still have been created: look at the list of validation runs. If it is not there, try again and ask for the pod log.')
  }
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

  importTerms: () => request('/api/subjects-import/terms'),
  importExtract: (payload) => request('/api/subjects-import/extract', { method: 'POST', body: JSON.stringify(payload) }),
  importRevise: (payload) => request('/api/subjects-import/revise', { method: 'POST', body: JSON.stringify(payload) }),
  importAnnotated: async (payload) => {
    const res = await fetch('/api/subjects-import/annotated', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || `Request failed: ${res.status}`)
    return res.blob()
  },
  importStatus: (job) => request(`/api/subjects-import/extract/${job}`),
  importPlan: (payload) => request('/api/subjects-import/plan', { method: 'POST', body: JSON.stringify(payload) }),
  importApply: (payload) => request('/api/subjects-import/apply', { method: 'POST', body: JSON.stringify(payload) }),

  descriptorFileUrl: (id) => `/api/validations/${id}/descriptor-file`,
  exportDocxUrl: (id) => `/api/validations/${id}/export.docx`,
  exportPdfUrl: (id) => `/api/validations/${id}/export.pdf`,
}
