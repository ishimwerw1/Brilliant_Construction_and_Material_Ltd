import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import { LanguageProvider } from './context/LanguageContext'
import { DataSyncProvider } from './context/DataSyncContext'

import Login from './pages/Login'
import Layout from './components/layout/Layout'
import Dashboard from './pages/Dashboard'

import Products from './pages/products/Products'
import ProductDetail from './pages/products/ProductDetail'
import Categories from './pages/categories/Categories'
import StockIn from './pages/stock/StockIn'
import StockMovements from './pages/stock/StockMovements'
import StockAdjustments from './pages/stock/StockAdjustments'
import LowStock from './pages/stock/LowStock'

import NewSale from './pages/sales/NewSale'
import Sales from './pages/sales/Sales'
import SaleDetail from './pages/sales/SaleDetail'
import OrdersList from './pages/orders/OrdersList'
import NewOrder from './pages/orders/NewOrder'
import OrderDetail from './pages/orders/OrderDetail'
import OrderReports from './pages/orders/OrderReports'
import OnDemandSale from './pages/onDemand/OnDemandSale'

import Customers from './pages/customers/Customers'
import CustomerDetail from './pages/customers/CustomerDetail'
import LoansDashboard from './pages/loans/LoansDashboard'
import LoansList from './pages/loans/LoansList'
import LoanPayments from './pages/loans/LoanPayments'
import LoanDetail from './pages/loans/LoanDetail'
import CustomerLoanDetail from './pages/loans/CustomerLoanDetail'

import Suppliers from './pages/suppliers/Suppliers'
import SupplierDebts from './pages/supplierDebts/SupplierDebts'
import Expenses from './pages/expenses/Expenses'
import Purchases from './pages/purchases/Purchases'
import Payments from './pages/payments/Payments'

import ReportsSales from './pages/reports/SalesReport'
import ReportsStock from './pages/reports/StockReport'
import ReportsCustomers from './pages/reports/CustomersReport'
import ReportsLoans from './pages/reports/LoansReport'
import ReportsFinancial from './pages/reports/FinancialReport'
import ReportsExpenses from './pages/reports/ExpenseReport'
import ReportsPurchases from './pages/reports/PurchaseReport'
import ReportsOnDemand from './pages/reports/OnDemandReport'
import ReportsUserPerformance from './pages/reports/UserPerformanceReport'
import ReportsProfitLoss from './pages/reports/ProfitLossReport'
import ReportsPurchaseVsSales from './pages/reports/PurchaseVsSalesReport'
import FinancialIntelligence from './pages/financial/FinancialIntelligence'

import Users from './pages/admin/Users'
import AuditLogs from './pages/admin/AuditLogs'
import SettingsPage from './pages/admin/SettingsPage'
import Backups from './pages/admin/Backups'
import Profile from './pages/Profile'

function Protected({ children, permission }) {
  const { user, hasPermission } = useAuth()
  if (!user) return <Navigate to="/login" replace />
  if (permission && !hasPermission(permission)) return <Navigate to="/dashboard" replace />
  return children
}

export default function App() {
  return (
    <LanguageProvider>
      <AuthProvider>
        <DataSyncProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<Protected><Layout /></Protected>}>
              <Route path="/" element={<Navigate to="/dashboard" replace />} />
              <Route path="/dashboard" element={<Protected permission="dashboard.read"><Dashboard /></Protected>} />

              <Route path="/products" element={<Protected permission="products.read"><Products /></Protected>} />
              <Route path="/products/:id" element={<Protected permission="products.read"><ProductDetail /></Protected>} />
              <Route path="/categories" element={<Protected permission="categories.read"><Categories /></Protected>} />
              <Route path="/stock/in" element={<Protected permission="stock.create"><StockIn /></Protected>} />
              <Route path="/stock/movements" element={<Protected permission="stock.read"><StockMovements /></Protected>} />
              <Route path="/stock/adjustments" element={<Protected permission="stock.adjust"><StockAdjustments /></Protected>} />
              <Route path="/stock/low" element={<Protected permission="products.read"><LowStock /></Protected>} />

              <Route path="/sales/new" element={<Protected permission="sales.create"><NewSale /></Protected>} />
              <Route path="/sales" element={<Protected permission="sales.read"><Sales /></Protected>} />
              <Route path="/sales/:id" element={<Protected permission="sales.read"><SaleDetail /></Protected>} />

              <Route path="/orders" element={<Protected permission="orders.read"><OrdersList variant="all" /></Protected>} />
              <Route path="/orders/new" element={<Protected permission="orders.create"><NewOrder /></Protected>} />
              <Route path="/orders/pending" element={<Protected permission="orders.read"><OrdersList variant="pending" /></Protected>} />
              <Route path="/orders/processing" element={<Protected permission="orders.read"><OrdersList variant="processing" /></Protected>} />
              <Route path="/orders/completed" element={<Protected permission="orders.read"><OrdersList variant="completed" /></Protected>} />
              <Route path="/orders/cancelled" element={<Protected permission="orders.read"><OrdersList variant="cancelled" /></Protected>} />
              <Route path="/orders/reports" element={<Protected permission="orders.read"><OrderReports /></Protected>} />
              <Route path="/orders/:id" element={<Protected permission="orders.read"><OrderDetail /></Protected>} />

              <Route path="/on-demand" element={<Protected permission="onDemand.read"><OnDemandSale /></Protected>} />

              <Route path="/customers" element={<Protected permission="customers.read"><Customers /></Protected>} />
              <Route path="/customers/:id" element={<Protected permission="customers.read"><CustomerDetail /></Protected>} />

              <Route path="/loans" element={<Protected permission="loans.read"><LoansDashboard /></Protected>} />
              <Route path="/loans/all" element={<Protected permission="loans.read"><LoansList variant="all" /></Protected>} />
              <Route path="/loans/paid" element={<Protected permission="loans.read"><LoansList variant="paid" /></Protected>} />
              <Route path="/loans/unpaid" element={<Protected permission="loans.read"><LoansList variant="unpaid" /></Protected>} />
              <Route path="/loans/partially-paid" element={<Protected permission="loans.read"><LoansList variant="partial" /></Protected>} />
              <Route path="/loans/overdue" element={<Protected permission="loans.read"><LoansList variant="overdue" /></Protected>} />
              <Route path="/loans/payments" element={<Protected permission="loans.read"><LoanPayments /></Protected>} />
              <Route path="/loans/customer/:customerId" element={<Protected permission="loans.read"><CustomerLoanDetail /></Protected>} />
              <Route path="/loans/:id" element={<Protected permission="loans.read"><LoanDetail /></Protected>} />

              <Route path="/suppliers" element={<Protected permission="suppliers.read"><Suppliers /></Protected>} />
              <Route path="/supplier-debts" element={<Protected permission="supplierDebts.read"><SupplierDebts /></Protected>} />
              <Route path="/expenses" element={<Protected permission="expenses.read"><Expenses /></Protected>} />
              <Route path="/purchases" element={<Protected permission="purchases.read"><Purchases /></Protected>} />
              <Route path="/payments" element={<Protected permission="payments.read"><Payments /></Protected>} />

              <Route path="/reports/sales" element={<Protected permission="reports.read"><ReportsSales /></Protected>} />
              <Route path="/reports/stock" element={<Protected permission="reports.read"><ReportsStock /></Protected>} />
              <Route path="/reports/customers" element={<Protected permission="reports.read"><ReportsCustomers /></Protected>} />
              <Route path="/reports/loans" element={<Protected permission="reports.read"><ReportsLoans /></Protected>} />
              <Route path="/reports/financial" element={<Protected permission="reports.read"><ReportsFinancial /></Protected>} />
              <Route path="/reports/expenses" element={<Protected permission="reports.read"><ReportsExpenses /></Protected>} />
              <Route path="/reports/purchases" element={<Protected permission="reports.read"><ReportsPurchases /></Protected>} />
              <Route path="/reports/on-demand" element={<Protected permission="reports.read"><ReportsOnDemand /></Protected>} />
              <Route path="/reports/user-performance" element={<Protected permission="reports.read"><ReportsUserPerformance /></Protected>} />
              <Route path="/reports/profit-loss" element={<Protected permission="reports.read"><ReportsProfitLoss /></Protected>} />
              <Route path="/reports/purchase-vs-sales" element={<Protected permission="reports.read"><ReportsPurchaseVsSales /></Protected>} />
              <Route path="/financial" element={<Protected permission="financial.read"><FinancialIntelligence /></Protected>} />

              <Route path="/users" element={<Protected permission="users.read"><Users /></Protected>} />
              <Route path="/audit-logs" element={<Protected permission="auditLogs.read"><AuditLogs /></Protected>} />
              <Route path="/settings" element={<Protected permission="settings.manage"><SettingsPage /></Protected>} />
              <Route path="/backups" element={<Protected permission="backups.read"><Backups /></Protected>} />
              <Route path="/profile" element={<Profile />} />
            </Route>
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </BrowserRouter>
        </DataSyncProvider>
      </AuthProvider>
    </LanguageProvider>
  )
}
