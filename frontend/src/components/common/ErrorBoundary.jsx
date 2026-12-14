import React from 'react'

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    // Keep diagnostics available in the browser console for support.
    console.error('Application error:', error, info)
  }

  render() {
    if (!this.state.error) return this.props.children

    return (
      <div className="min-vh-100 d-flex align-items-center justify-content-center bg-light p-3">
        <div className="card shadow-sm border-0 text-center p-4" style={{ maxWidth: 520 }}>
          <div className="mb-3">
            <span
              className="d-inline-flex align-items-center justify-content-center rounded-circle bg-white border"
              style={{ width: 64, height: 64 }}
            >
              <i className="bi bi-exclamation-triangle text-warning fs-3" />
            </span>
          </div>
          <h4 className="fw-bold mb-2">Something went wrong</h4>
          <p className="text-muted small mb-4">
            Inventory Management System hit an unexpected error. Your saved data is safe.
            Reload the page to continue.
          </p>
          <div className="d-flex justify-content-center gap-2">
            <button className="btn btn-primary" onClick={() => window.location.reload()}>
              <i className="bi bi-arrow-clockwise me-1" />Reload application
            </button>
            <a className="btn btn-outline-secondary" href="/login">Go to login</a>
          </div>
          <details className="text-start mt-4">
            <summary className="small text-muted">Technical details</summary>
            <pre className="small bg-light border rounded p-2 mt-2 mb-0" style={{ whiteSpace: 'pre-wrap' }}>
              {String(this.state.error?.message || this.state.error)}
            </pre>
          </details>
        </div>
      </div>
    )
  }
}
