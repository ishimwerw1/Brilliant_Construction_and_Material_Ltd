// Layout.jsx
import { Outlet, useLocation } from 'react-router-dom'
import Topbar from './Topbar'

export default function Layout() {
  const location = useLocation()

  return (
    <div className="bcml-app d-flex flex-column min-vh-100 bg-light">
      <Topbar />
      <main className="bcml-page flex-grow-1 w-100 p-3 p-md-4">
        <div className="page-anim w-100" key={location.pathname}>
          <Outlet />
        </div>
      </main>
      <footer className="text-center text-muted small py-3 px-3 border-top no-print mt-auto bg-white">
        © {new Date().getFullYear()} Inventory Management System
      </footer>
    </div>
  )
}
