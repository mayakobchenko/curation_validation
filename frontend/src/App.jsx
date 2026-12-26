import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Button } from 'antd'
import Dashboard from './pages/Dashboard.jsx'
import NewValidation from './pages/NewValidation.jsx'
import ValidationForm from './pages/ValidationForm.jsx'
import SubjectsImport from './pages/SubjectsImport.jsx'
import TopBar from './components/TopBar.jsx'

function LoggedOut() {
  const login = () => { sessionStorage.removeItem('loggedOut'); window.location.href = '/auth/login' }
  return (
    <div className="page-shell" style={{ maxWidth: 520, margin: '12vh auto', textAlign: 'center' }}>
      <div className="card">
        <h1 className="page-title">You are logged out</h1>
        <p>You are logged out of the Curation Validator. Your EBRAINS account itself stays signed in in this browser.</p>
        <Button type="primary" size="large" onClick={login}>Log in again</Button>
      </div>
    </div>
  )
}

export default function App() {
  if (sessionStorage.getItem('loggedOut')) return <LoggedOut />
  return (
    <BrowserRouter>
      <TopBar />
      <div className="page-shell">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/new" element={<NewValidation />} />
          <Route path="/subjects-import" element={<SubjectsImport />} />
          <Route path="/validations/:id" element={<ValidationForm />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
    </BrowserRouter>
  )
}
