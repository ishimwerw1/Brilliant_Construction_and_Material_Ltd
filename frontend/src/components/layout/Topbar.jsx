import { useEffect, useMemo, useRef, useState } from 'react'
import { Dropdown, Badge, Button } from 'react-bootstrap'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import api from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'

const DESKTOP_QUERY = '(min-width: 1240px)'

const initials = (name) =>
  (name || '?').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()

const iconFor = (type) => ({
  LOW_STOCK: 'bi-exclamation-triangle',
  OUT_OF_STOCK: 'bi-x-octagon',
  NEW_SALE: 'bi-cart-check',
  NEW_ORDER: 'bi-clipboard-plus',
  LOAN_CREATED: 'bi-cash-coin',
  LOAN_REPAYMENT: 'bi-cash-stack',
  LOAN_OVERDUE: 'bi-alarm',
  STOCK_IN: 'bi-box-arrow-in-down',
  STOCK_ADJUSTMENT: 'bi-sliders',
  SYSTEM: 'bi-info-circle'
}[type] || 'bi-bell')

const colorFor = (type) => ({
  LOW_STOCK: '#b7791f',
  OUT_OF_STOCK: '#c0392b',
  NEW_SALE: '#1e7e46',
  NEW_ORDER: '#1a6fb5',
  LOAN_CREATED: '#b7791f',
  LOAN_REPAYMENT: '#1e7e46',
  LOAN_OVERDUE: '#c0392b',
  STOCK_IN: '#0d3b66',
  STOCK_ADJUSTMENT: '#6c757d'
}[type] || '#51607a')

function isItemActive(to, pathname, search) {
  const [path, query = ''] = to.split('?')

  if (query) {
    if (pathname !== path) return false
    const itemTab = new URLSearchParams(query).get('tab')
    const currentTab = new URLSearchParams(search).get('tab') || 'overview'
    if (itemTab === 'purchase') return currentTab === 'purchase' || currentTab === 'sales'
    return currentTab === itemTab
  }

  if (path === '/financial') {
    const currentTab = new URLSearchParams(search).get('tab') || 'overview'
    return pathname === '/financial' && !['purchase', 'sales', 'vat'].includes(currentTab)
  }

  if (path === '/dashboard') return pathname === '/dashboard'
  if (path === '/products') return pathname === '/products' || pathname.startsWith('/products/')
  if (path === '/customers') return pathname === '/customers' || pathname.startsWith('/customers/')
  if (path === '/loans') return pathname === '/loans'
  if (path === '/orders') {
    if (pathname === '/orders') return true
    // Treat /orders/:id detail routes as part of "All Orders", but not the static sub-pages.
    if (!pathname.startsWith('/orders/')) return false
    const segment = pathname.split('/')[2]
    return !['new', 'pending', 'processing', 'completed', 'cancelled', 'reports'].includes(segment)
  }
  if (path === '/sales') return pathname === '/sales' || (pathname.startsWith('/sales/') && pathname !== '/sales/new')
  if (path === '/purchases') return pathname === '/purchases' || pathname.startsWith('/purchases/')
  if (path === '/suppliers') return pathname === '/suppliers' || pathname.startsWith('/suppliers/')
  if (path === '/expenses') return pathname === '/expenses' || pathname.startsWith('/expenses/')
  if (path === '/payments') return pathname === '/payments' || pathname.startsWith('/payments/')
  return pathname === path
}

function buildNavGroups(t, hasPermission) {
  const groups = [
    {
      key: 'inventory',
      label: t('inventory'),
      icon: 'bi-boxes',
      items: [
        { to: '/products', label: t('products'), icon: 'bi-box-seam', allowed: hasPermission('products.read') },
        { to: '/categories', label: t('categories'), icon: 'bi-diagram-3', allowed: hasPermission('categories.read') },
        { to: '/stock/in', label: t('stockIn'), icon: 'bi-box-arrow-in-down', allowed: hasPermission('stock.create') },
        { to: '/stock/movements', label: t('stockMovement'), icon: 'bi-arrow-left-right', allowed: hasPermission('stock.read') },
        { to: '/stock/adjustments', label: t('stockAdjustments'), icon: 'bi-sliders', allowed: hasPermission('stock.adjust') },
        { to: '/stock/low', label: t('lowStockAlerts'), icon: 'bi-exclamation-triangle', allowed: hasPermission('products.read') }
      ]
    },
    {
      key: 'sales',
      label: t('sales'),
      icon: 'bi-cart-check',
      items: [
        { to: '/sales/new', label: t('newSale'), icon: 'bi-cart-plus', allowed: hasPermission('sales.create') },
        { to: '/sales', label: t('sales'), icon: 'bi-receipt', allowed: hasPermission('sales.read') },
        { to: '/on-demand', label: t('onDemand'), icon: 'bi-shuffle', allowed: hasPermission('onDemand.read') }
      ]
    },
    {
      key: 'purchases',
      label: t('purchases'),
      icon: 'bi-cart4',
      items: [
        { to: '/purchases', label: t('allPurchases'), icon: 'bi-cart4', allowed: hasPermission('purchases.read') },
        { to: '/suppliers', label: t('suppliers'), icon: 'bi-truck', allowed: hasPermission('suppliers.read') },
        { to: '/supplier-debts', label: t('supplierDebts'), icon: 'bi-cash-coin', allowed: hasPermission('supplierDebts.read') }
      ]
    },
    {
      key: 'customers',
      label: t('customers'),
      icon: 'bi-people',
      items: [
        { to: '/customers', label: t('customers'), icon: 'bi-people', allowed: hasPermission('customers.read') },
        { to: '/payments', label: t('payments'), icon: 'bi-wallet2', allowed: hasPermission('payments.read') }
      ]
    },
    {
      key: 'loans',
      label: t('loans'),
      icon: 'bi-cash-coin',
      base: '/loans',
      items: [
        { to: '/loans', label: t('loansDashboard'), icon: 'bi-speedometer2', allowed: hasPermission('loans.read') },
        { to: '/loans/all', label: t('allLoans'), icon: 'bi-list-ul', allowed: hasPermission('loans.read') },
        { to: '/loans/paid', label: t('paidLoans'), icon: 'bi-check-circle', allowed: hasPermission('loans.read') },
        { to: '/loans/unpaid', label: t('unpaidLoans'), icon: 'bi-exclamation-circle', allowed: hasPermission('loans.read') },
        { to: '/loans/partially-paid', label: t('partiallyPaidLoans'), icon: 'bi-circle-half', allowed: hasPermission('loans.read') },
        { to: '/loans/overdue', label: t('overdueLoans'), icon: 'bi-alarm', allowed: hasPermission('loans.read') },
        { to: '/loans/payments', label: t('loanPayments'), icon: 'bi-wallet2', allowed: hasPermission('loans.read') },
        { to: '/reports/loans', label: t('loanReports'), icon: 'bi-credit-card-2-front', allowed: hasPermission('reports.read') }
      ]
    },
    {
      key: 'orders',
      label: t('orders'),
      icon: 'bi-clipboard-check',
      base: '/orders',
      items: [
        { to: '/orders', label: t('allOrders'), icon: 'bi-list-ul', allowed: hasPermission('orders.read') },
        { to: '/orders/new', label: t('newOrder'), icon: 'bi-plus-lg', allowed: hasPermission('orders.create') },
        { to: '/orders/pending', label: t('pendingOrders'), icon: 'bi-hourglass-split', allowed: hasPermission('orders.read') },
        { to: '/orders/processing', label: t('processingOrders'), icon: 'bi-gear', allowed: hasPermission('orders.read') },
        { to: '/orders/completed', label: t('completedOrders'), icon: 'bi-check2-circle', allowed: hasPermission('orders.read') },
        { to: '/orders/cancelled', label: t('cancelledOrders'), icon: 'bi-x-circle', allowed: hasPermission('orders.read') },
        { to: '/orders/reports', label: t('orderReports'), icon: 'bi-bar-chart-line', allowed: hasPermission('orders.read') }
      ]
    },
    {
      key: 'finance',
      label: t('finance'),
      icon: 'bi-bank',
      items: [
        { to: '/expenses', label: t('expenses'), icon: 'bi-receipt-cutoff', allowed: hasPermission('expenses.read') },
        { to: '/financial', label: t('financialIntelligence'), icon: 'bi-bank', allowed: hasPermission('financial.read') },
        { to: '/financial?tab=purchase', label: t('ebmInvoices'), icon: 'bi-file-earmark-text', allowed: hasPermission('financial.read') },
        { to: '/financial?tab=vat', label: t('vatAnalysis'), icon: 'bi-percent', allowed: hasPermission('financial.read') },
        { to: '/reports/profit-loss', label: t('profitLoss'), icon: 'bi-bar-chart-line', allowed: hasPermission('reports.read') },
        { to: '/reports/financial', label: t('financialReports'), icon: 'bi-bank', allowed: hasPermission('reports.read') }
      ]
    },
    {
      key: 'reports',
      label: t('reports'),
      icon: 'bi-graph-up-arrow',
      align: 'end',
      items: [
        { to: '/reports/sales', label: t('salesReports'), icon: 'bi-graph-up-arrow', allowed: hasPermission('reports.read') },
        { to: '/reports/stock', label: t('stockReports'), icon: 'bi-boxes', allowed: hasPermission('reports.read') },
        { to: '/reports/purchases', label: t('purchaseReports'), icon: 'bi-cart4', allowed: hasPermission('reports.read') },
        { to: '/reports/customers', label: t('customerReports'), icon: 'bi-person-lines-fill', allowed: hasPermission('reports.read') },
        { to: '/reports/loans', label: t('loanReports'), icon: 'bi-credit-card-2-front', allowed: hasPermission('reports.read') },
        { to: '/reports/expenses', label: t('expenseReports'), icon: 'bi-receipt-cutoff', allowed: hasPermission('reports.read') },
        { to: '/reports/on-demand', label: t('onDemand'), icon: 'bi-shuffle', allowed: hasPermission('reports.read') },
        { to: '/reports/user-performance', label: t('userPerformanceReport'), icon: 'bi-person-check', allowed: hasPermission('reports.read') },
        { to: '/reports/purchase-vs-sales', label: t('purchaseVsSales'), icon: 'bi-arrow-left-right', allowed: hasPermission('reports.read') }
      ]
    },
    {
      key: 'administration',
      label: t('administration'),
      icon: 'bi-shield-lock',
      align: 'end',
      items: [
        { to: '/users', label: t('users'), icon: 'bi-person-gear', allowed: hasPermission('users.read') },
        { to: '/audit-logs', label: t('auditLogs'), icon: 'bi-journal-text', allowed: hasPermission('auditLogs.read') },
        { to: '/settings', label: t('settings'), icon: 'bi-gear', allowed: hasPermission('settings.manage') },
        { to: '/backups', label: t('backups'), icon: 'bi-database', allowed: hasPermission('backups.read') }
      ]
    }
  ]

  return groups
    .map((group) => ({ ...group, items: group.items.filter((item) => item.allowed) }))
    .filter((group) => group.items.length > 0)
}

function TopNavDropdown({ group, pathname, search }) {
  const locationKey = `${pathname}${search}`
  const [openKey, setOpenKey] = useState(null)
  const [mounted, setMounted] = useState(false)
  const [closing, setClosing] = useState(false)
  const open = openKey === locationKey
  const wrapRef = useRef(null)
  const triggerRef = useRef(null)
  const menuRef = useRef(null)
  const menuId = `bcml-nav-menu-${group.key}`
  const triggerId = `bcml-nav-trigger-${group.key}`
  const active = group.items.some((item) => isItemActive(item.to, pathname, search))
    || (group.base ? pathname === group.base || pathname.startsWith(`${group.base}/`) : false)

  useEffect(() => {
    if (!open) return undefined

    const handleOutside = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpenKey(null)
    }
    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        setOpenKey(null)
        triggerRef.current?.focus()
      }
    }

    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('touchstart', handleOutside, { passive: true })
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('touchstart', handleOutside)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [open])

  // Keep the panel mounted briefly so the close animation can play.
  /* eslint-disable react/set-state-in-effect */
  useEffect(() => {
    if (open) {
      setMounted(true)
      setClosing(false)
      return undefined
    }
    if (!mounted) return undefined

    setClosing(true)
    const timer = window.setTimeout(() => {
      setMounted(false)
      setClosing(false)
    }, 150)
    return () => window.clearTimeout(timer)
  }, [open, mounted])
  /* eslint-enable react/set-state-in-effect */

  const focusItems = (position = 'first') => {
    window.requestAnimationFrame(() => {
      const links = Array.from(menuRef.current?.querySelectorAll('a') || [])
      if (!links.length) return
      links[position === 'last' ? links.length - 1 : 0]?.focus()
    })
  }

  const handleTriggerKeyDown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpenKey(locationKey)
      focusItems(event.key === 'ArrowUp' ? 'last' : 'first')
    }
  }

  const handleMenuKeyDown = (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const links = Array.from(menuRef.current?.querySelectorAll('a') || [])
    if (!links.length) return

    if (event.key === 'Home') return links[0].focus()
    if (event.key === 'End') return links[links.length - 1].focus()

    const current = links.indexOf(document.activeElement)
    const nextIndex = event.key === 'ArrowDown'
      ? (current + 1) % links.length
      : (current - 1 + links.length) % links.length
    return links[nextIndex].focus()
  }

  const handleBlur = (event) => {
    if (!wrapRef.current?.contains(event.relatedTarget)) setOpenKey(null)
  }

  return (
    <div
      ref={wrapRef}
      className={`bcml-nav-item${active ? ' active' : ''}${open ? ' open' : ''}`}
      onBlur={handleBlur}
    >
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        className="bcml-nav-toggle"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpenKey(open ? null : locationKey)}
        onKeyDown={handleTriggerKeyDown}
      >
        <i className={`bi ${group.icon}`} aria-hidden="true" />
        <span>{group.label}</span>
        <i className="bi bi-chevron-down bcml-caret" aria-hidden="true" />
      </button>

      {mounted && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-labelledby={triggerId}
          className={`bcml-dropdown-menu${group.align === 'end' ? ' bcml-dropdown-menu--end' : ''}${closing ? ' bcml-dropdown-menu--closing' : ''}`}
          onKeyDown={handleMenuKeyDown}
        >
          <div className="bcml-dropdown-header">{group.label}</div>
          {group.items.map((item) => {
            const itemActive = isItemActive(item.to, pathname, search)
            return (
              <Link
                key={item.to}
                to={item.to}
                role="menuitem"
                className={`bcml-dropdown-link${itemActive ? ' active' : ''}`}
                aria-current={itemActive ? 'page' : undefined}
                onClick={() => setOpenKey(null)}
              >
                <i className={`bi ${item.icon}`} aria-hidden="true" />
                <span>{item.label}</span>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function Topbar() {
  const { user, logout, hasPermission } = useAuth()
  const { lang, setLang, t } = useLanguage()
  const navigate = useNavigate()
  const location = useLocation()
  const [notifications, setNotifications] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [showNotif, setShowNotif] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [mobileGroup, setMobileGroup] = useState(null)
  const timerRef = useRef(null)

  const navGroups = useMemo(() => buildNavGroups(t, hasPermission), [t, hasPermission])

  const loadNotifications = async () => {
    try {
      const { data } = await api.get('/notifications', { params: { limit: 15 } })
      setNotifications(data.data.notifications)
      setUnreadCount(data.data.notifications.filter((n) => !n.readBy?.some((id) => id === user?._id)).length)
    } catch { /* silent */ }
  }

  useEffect(() => {
    loadNotifications()
    timerRef.current = setInterval(loadNotifications, 30000)
    return () => clearInterval(timerRef.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    setMobileOpen(false)
  }, [location.pathname, location.search])

  useEffect(() => {
    if (!mobileOpen) return undefined
    const media = window.matchMedia(DESKTOP_QUERY)
    const handleChange = (event) => {
      if (event.matches) setMobileOpen(false)
    }
    media.addEventListener?.('change', handleChange)
    return () => media.removeEventListener?.('change', handleChange)
  }, [mobileOpen])

  useEffect(() => {
    if (!mobileOpen) return undefined
    const body = document.body
    const previousOverflow = body.style.overflow
    const previousPadding = body.style.paddingRight
    const scrollbar = window.innerWidth - document.documentElement.clientWidth
    body.style.overflow = 'hidden'
    if (scrollbar > 0) body.style.paddingRight = `${scrollbar}px`
    return () => {
      body.style.overflow = previousOverflow
      body.style.paddingRight = previousPadding
    }
  }, [mobileOpen])

  useEffect(() => {
    if (!mobileOpen) return
    const activeGroup = navGroups.find((group) =>
      group.items.some((item) => isItemActive(item.to, location.pathname, location.search))
        || (group.base ? location.pathname === group.base || location.pathname.startsWith(`${group.base}/`) : false)
    )
    setMobileGroup(activeGroup?.key || null)
  }, [mobileOpen, navGroups, location.pathname, location.search])

  const markAllRead = async () => {
    await api.put('/notifications/read-all')
    loadNotifications()
  }

  const clearNotifications = async () => {
    try {
      const { data } = await api.delete('/notifications')
      await loadNotifications()
      // eslint-disable-next-line no-alert
      window.alert(data.message || 'All notifications cleared')
    } catch { /* silent */ }
  }

  const handleLogout = async () => {
    await logout()
    navigate('/login')
  }

  const dashboardActive = location.pathname === '/dashboard'

  return (
    <header className="bcml-navbar no-print">
      <nav className="bcml-navbar-inner" aria-label="Main navigation">
        <div className="bcml-nav-left">
          <button
            type="button"
            className="bcml-icon-btn bcml-mobile-toggle"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            aria-controls="bcml-mobile-nav"
            onClick={() => setMobileOpen((value) => !value)}
          >
            <i className={`bi ${mobileOpen ? 'bi-x-lg' : 'bi-list'}`} aria-hidden="true" />
          </button>

          <Link to="/dashboard" className="bcml-brand" onClick={() => setMobileOpen(false)}>
            <img src="/logo.png" alt="Inventory Management System logo" className="bcml-brand-logo" />
            <span className="bcml-brand-text">
              <span className="bcml-brand-title">Inventory Management</span>
              <span className="bcml-brand-subtitle">System</span>
            </span>
          </Link>
        </div>

        <div className="bcml-desktop-nav">
          <div className={`bcml-nav-item${dashboardActive ? ' active' : ''}`}>
            <NavLink to="/dashboard" end className="bcml-nav-toggle">
              <i className="bi bi-speedometer2" aria-hidden="true" />
              <span>{t('dashboard')}</span>
            </NavLink>
          </div>
          {navGroups.map((group) => (
            <TopNavDropdown
              key={group.key}
              group={group}
              pathname={location.pathname}
              search={location.search}
            />
          ))}
        </div>

        <div className="bcml-nav-actions">
          <button
            type="button"
            className="bcml-icon-btn bcml-lang-btn"
            onClick={() => setLang(lang === 'en' ? 'rw' : 'en')}
            title={t('language')}
            aria-label={`${t('language')}: ${lang === 'en' ? 'Kinyarwanda' : 'English'}`}
          >
            <i className="bi bi-translate" aria-hidden="true" />
            <span className="bcml-lang-text">{lang === 'en' ? 'RW' : 'EN'}</span>
          </button>

          <Dropdown
            align="end"
            show={showNotif}
            onToggle={(value) => {
              setShowNotif(value)
              if (value) loadNotifications()
            }}
            onSelect={() => setShowNotif(false)}
          >
            <Dropdown.Toggle
              as="button"
              type="button"
              id="bcml-notifications-toggle"
              className="bcml-icon-btn"
              aria-label={t('notifications')}
            >
              <i className="bi bi-bell" aria-hidden="true" />
              {unreadCount > 0 && (
                <Badge bg="danger" pill className="bcml-notification-badge">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </Badge>
              )}
            </Dropdown.Toggle>
            <Dropdown.Menu align="end" className="bcml-action-menu bcml-notif-menu">
              <div className="d-flex justify-content-between align-items-center px-3 py-2 border-bottom sticky-top bg-white">
                <strong className="small">{t('notifications')}</strong>
                <div className="d-flex align-items-center gap-2">
                  {notifications.length > 0 && (
                    <Button variant="link" size="sm" className="p-0 text-decoration-none small text-danger" onClick={clearNotifications} title="Delete all notifications">
                      <i className="bi bi-trash me-1" />Clear
                    </Button>
                  )}
                  {unreadCount > 0 && (
                    <Button variant="link" size="sm" className="p-0 text-decoration-none small" onClick={markAllRead}>
                      {t('markAllRead')}
                    </Button>
                  )}
                </div>
              </div>
              {notifications.length === 0 ? (
                <div className="text-center text-muted py-4 small">{t('noNotifications')}</div>
              ) : (
                notifications.map((n) => {
                  const read = n.readBy?.some((id) => id === user?._id)
                  return (
                    <Dropdown.Item
                      as={Link}
                      to={n.link || '#'}
                      key={n._id}
                      className={`py-2 border-bottom text-wrap ${read ? '' : 'bg-light'}`}
                      onClick={async () => { try { await api.put(`/notifications/${n._id}/read`) } catch { /* silent */ } }}
                    >
                      <div className="d-flex gap-2">
                        <i className={`bi ${iconFor(n.type)} mt-1 flex-shrink-0`} style={{ color: colorFor(n.type) }} />
                        <div className="flex-grow-1 overflow-hidden">
                          <div className="small fw-semibold text-truncate">{n.title}</div>
                          <div className="text-muted text-break" style={{ fontSize: '0.78rem' }}>{n.message}</div>
                          <div className="text-muted" style={{ fontSize: '0.68rem' }}>{new Date(n.createdAt).toLocaleString()}</div>
                        </div>
                      </div>
                    </Dropdown.Item>
                  )
                })
              )}
            </Dropdown.Menu>
          </Dropdown>

          <Dropdown align="end">
            <Dropdown.Toggle
              as="button"
              type="button"
              id="bcml-profile-toggle"
              className="bcml-profile-btn"
              aria-label={t('profile')}
            >
              <span className="bcml-avatar">{initials(user?.fullName)}</span>
              <span className="bcml-profile-name">{user?.fullName}</span>
              <i className="bi bi-chevron-down bcml-caret" aria-hidden="true" />
            </Dropdown.Toggle>
            <Dropdown.Menu align="end" className="bcml-action-menu">
              <Dropdown.Header>
                <div className="fw-semibold text-truncate">{user?.fullName}</div>
                <small className="text-muted d-block text-truncate">{user?.role?.name}</small>
              </Dropdown.Header>
              <Dropdown.Divider />
              <Dropdown.Item as={Link} to="/profile"><i className="bi bi-person me-2" />{t('profile')}</Dropdown.Item>
              <Dropdown.Divider />
              <Dropdown.Item onClick={handleLogout} className="text-danger"><i className="bi bi-box-arrow-right me-2" />{t('logout')}</Dropdown.Item>
            </Dropdown.Menu>
          </Dropdown>
        </div>
      </nav>

      {mobileOpen && (
        <>
          <div className="bcml-mobile-backdrop" onClick={() => setMobileOpen(false)} />
          <div className="bcml-mobile-panel" id="bcml-mobile-nav">
            <div className="bcml-mobile-nav">
              <NavLink
                to="/dashboard"
                end
                className={({ isActive }) => `bcml-mobile-link${isActive ? ' active' : ''}`}
                onClick={() => setMobileOpen(false)}
              >
                <i className="bi bi-speedometer2" aria-hidden="true" />
                <span>{t('dashboard')}</span>
              </NavLink>

              {navGroups.map((group) => {
                const groupActive = group.items.some((item) => isItemActive(item.to, location.pathname, location.search))
                  || (group.base ? location.pathname === group.base || location.pathname.startsWith(`${group.base}/`) : false)
                const expanded = mobileGroup === group.key
                return (
                  <div
                    key={group.key}
                    className={`bcml-mobile-group${groupActive ? ' active' : ''}${expanded ? ' open' : ''}`}
                  >
                    <button
                      type="button"
                      className="bcml-mobile-group-btn"
                      aria-expanded={expanded}
                      aria-controls={`bcml-mobile-group-${group.key}`}
                      onClick={() => setMobileGroup(expanded ? null : group.key)}
                    >
                      <i className={`bi ${group.icon}`} aria-hidden="true" />
                      <span>{group.label}</span>
                      <i className="bi bi-chevron-down bcml-caret" aria-hidden="true" />
                    </button>
                    <div className="bcml-mobile-sublinks" id={`bcml-mobile-group-${group.key}`}>
                      <div>
                        {group.items.map((item) => {
                          const itemActive = isItemActive(item.to, location.pathname, location.search)
                          return (
                            <Link
                              key={item.to}
                              to={item.to}
                              className={`bcml-mobile-sublink${itemActive ? ' active' : ''}`}
                              aria-current={itemActive ? 'page' : undefined}
                              onClick={() => setMobileOpen(false)}
                            >
                              <i className={`bi ${item.icon}`} aria-hidden="true" />
                              <span>{item.label}</span>
                            </Link>
                          )
                        })}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </>
      )}
    </header>
  )
}
