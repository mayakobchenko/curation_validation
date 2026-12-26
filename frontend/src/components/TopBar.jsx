import { useEffect, useState } from 'react'
import { Button } from 'antd'
import { Link, NavLink } from 'react-router-dom'
import { api } from '../api.js'

const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '?'

export default function TopBar() {
  const [user, setUser] = useState(null)

  useEffect(() => {
    api.me().then(setUser).catch(() => setUser(null))
  }, [])

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link to="/" className="brand">
          <picture>
            <source srcSet="/ebrains-logo-dark.svg" media="(prefers-color-scheme: dark)" />
            <img src="/ebrains-logo.svg" alt="EBRAINS" />
          </picture>
          <span className="brand-name">Curation Validator</span>
        </Link>
        <nav className="topnav">
          <NavLink to="/" end>Validation runs</NavLink>
          <NavLink to="/new">New validation</NavLink>
          <NavLink to="/subjects-import">Import subjects</NavLink>
        </nav>
        <div className="userchip">
          {user && <><span className="avatar">{initials(user.name)}</span><span>{user.name}</span></>}
          {user ? (
            <Button onClick={() => api.logout().then(() => { sessionStorage.setItem('loggedOut', '1'); window.location.assign('/') })}>Log out</Button>
          ) : (
            <Button type="primary" href="/auth/login">Log in</Button>
          )}
        </div>
      </div>
    </header>
  )
}
