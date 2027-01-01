import { NavLink, Outlet } from 'react-router-dom'
import { ApiStatus } from './ApiStatus'

/**
 * Shared application shell. Feature pages (ledger, imports, …) add a link here
 * and a <Route> in App.tsx.
 */
const links = [
  { to: '/', label: 'System status', end: true },
  { to: '/stock', label: 'Stock', end: false },
]

export function Layout() {
  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          StockRoom <span className="muted">· Greenkettle Pharmacy Group</span>
        </div>
        <nav className="nav">
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.end}
              className={({ isActive }) => (isActive ? 'active' : undefined)}
            >
              {link.label}
            </NavLink>
          ))}
        </nav>
        <div className="user">
          <ApiStatus />
        </div>
      </header>
      <main className="content">
        <Outlet />
      </main>
    </div>
  )
}
