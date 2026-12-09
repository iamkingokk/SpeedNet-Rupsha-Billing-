import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, setAuthToken, setOnUnauthorized } from './api/client';
import { AppsScriptView } from './components/AppsScriptView';
import { CustomersView } from './components/CustomersView';
import { DashboardView } from './components/DashboardView';
import { DataUploadView } from './components/DataUploadView';
import { DiscordView } from './components/DiscordView';
import { DueAlertView } from './components/DueAlertView';
import { EmployeesView } from './components/EmployeesView';
import { HeaderBar } from './components/HeaderBar';
import { InvoiceModal } from './components/InvoiceModal';
import { LoginPage } from './components/LoginPage';
import { MikrotikView } from './components/MikrotikView';
import { MobileBottomNav } from './components/MobileBottomNav';
import { OfflineIndicator } from './components/OfflineIndicator';
import { OltView } from './components/OltView';
import { PaidCustomersView } from './components/PaidCustomersView';
import { PonView } from './components/PonView';
import { NAV_ITEMS, Sidebar } from './components/Sidebar';
import { WhatsAppModal, type WhatsAppModalPayload } from './components/WhatsAppModal';
import type {
  Customer,
  EmployeePublic,
  ExpiryCategory,
  MikrotikSession,
  NavSection,
  PaymentReceipt,
  PonArea,
  PonGroup,
  UploadPreviewRow,
  VsolOnuRecord,
} from './types/portal';
import { getDaysUntilExpiry, getLocalISODate } from './utils/billing';

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('speednet_theme') === 'dark';
    } catch {
      return false;
    }
  });

  const [authLoading, setAuthLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [sheetsWarning, setSheetsWarning] = useState<string | null>(null);
  const [employee, setEmployee] = useState<EmployeePublic | null>(null);

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [receipts, setReceipts] = useState<PaymentReceipt[]>([]);
  const [employees, setEmployees] = useState<EmployeePublic[]>([]);
  const [pons, setPons] = useState<PonGroup[]>([]);
  const [areas, setAreas] = useState<PonArea[]>([]);
  const [mikrotikSessions, setMikrotikSessions] = useState<MikrotikSession[]>([]);
  const [oltOnus, setOltOnus] = useState<VsolOnuRecord[]>([]);
  const [referenceDate, setReferenceDate] = useState<string>(getLocalISODate());
  const [refreshing, setRefreshing] = useState(false);

  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [dueBucketFilter, setDueBucketFilter] = useState<ExpiryCategory | 'all'>('all');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Modals
  const [whatsAppPayload, setWhatsAppPayload] = useState<WhatsAppModalPayload | null>(null);
  const [activeInvoice, setActiveInvoice] = useState<PaymentReceipt | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Sync Tailwind v4 .dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('speednet_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage restrictions
    }
  }, [darkMode]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3200);
  }, []);

  const loadPortalData = useCallback(
    async (refreshFromSheets = false) => {
      setRefreshing(true);
      try {
        const data = await api.getPortalData(refreshFromSheets);
        setCustomers(data.customers);
        setReceipts(data.receipts);
        setEmployees(data.employees);
        setPons(data.pons || []);
        setAreas(data.areas || []);
        setMikrotikSessions(data.mikrotikSessions || []);
        setOltOnus(data.oltOnus || []);
        setReferenceDate(data.referenceDate || getLocalISODate());
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to refresh portal data');
      } finally {
        setRefreshing(false);
      }
    },
    [showToast]
  );

  const selectSection = useCallback((sec: NavSection) => {
    setActiveSection(sec);
    if (sec === 'dueAlert') setDueBucketFilter('all');
    try {
      const targetHash = `#${sec}`;
      if (window.location.hash !== targetHash) {
        window.history.replaceState(null, '', targetHash);
      }
    } catch {
      // ignore history restrictions
    }
  }, []);

  const handleAuthSuccess = useCallback(
    (emp: EmployeePublic) => {
      setEmployee(emp);
      setNeedsSetup(false);
      // Restore URL hash section if permitted; otherwise select first permitted section
      const rawHash =
        typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '') : '';
      const hashItem = NAV_ITEMS.find(
        (item) => item.id === rawHash && emp.permissions[item.id]
      );
      const firstPermitted = NAV_ITEMS.find((item) => emp.permissions[item.id]);
      const nextSection = hashItem ? hashItem.id : firstPermitted ? firstPermitted.id : 'dashboard';
      setActiveSection(nextSection);
      void loadPortalData();
    },
    [loadPortalData]
  );

  const loadAuthStatus = useCallback(async () => {
    setAuthLoading(true);
    try {
      const status = await api.getAuthStatus();
      setNeedsSetup(status.needsSetup);
      setSheetsWarning(status.sheetsWarning || null);
      if (status.employee) {
        handleAuthSuccess(status.employee);
      }
    } catch {
      setNeedsSetup(false);
    } finally {
      setAuthLoading(false);
    }
  }, [handleAuthSuccess]);

  useEffect(() => {
    void loadAuthStatus();
  }, [loadAuthStatus]);

  useEffect(() => {
    setOnUnauthorized(() => {
      setEmployee(null);
      setCustomers([]);
      setReceipts([]);
      setEmployees([]);
      setPons([]);
      setAreas([]);
      setMikrotikSessions([]);
      setOltOnus([]);
      void loadAuthStatus();
    });
    return () => setOnUnauthorized(null);
  }, [loadAuthStatus]);

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setAuthToken(null);
    setEmployee(null);
    setCustomers([]);
    setReceipts([]);
    setEmployees([]);
    setPons([]);
    setAreas([]);
    setMikrotikSessions([]);
    setOltOnus([]);
    try {
      if (window.location.hash) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    } catch {
      // ignore
    }
    void loadAuthStatus();
  }, [loadAuthStatus]);

  // Alert count for sidebar badge (expired + expiring within 5 days)
  const alertCount = useMemo(() => {
    return customers.filter(
      (c) => c.status !== 'Disabled' && getDaysUntilExpiry(c.expDate, referenceDate) <= 5
    ).length;
  }, [customers, referenceDate]);

  // Customer CRUD handlers
  const handleCreateCustomer = useCallback(
    async (payload: Parameters<typeof api.createCustomer>[0]) => {
      const res = await api.createCustomer(payload);
      setCustomers((prev) => [res.customer, ...prev]);
      showToast(`Customer ${res.customer.name} added.`);
    },
    [showToast]
  );

  const handleUpdateCustomer = useCallback(
    async (id: string, payload: Parameters<typeof api.updateCustomer>[1]) => {
      const res = await api.updateCustomer(id, payload);
      setCustomers((prev) => prev.map((c) => (c.id === res.customer.id ? res.customer : c)));
      showToast(`Customer ${res.customer.name} updated.`);
    },
    [showToast]
  );

  const handleDeleteCustomer = useCallback(
    async (id: string) => {
      await api.deleteCustomer(id);
      setCustomers((prev) => prev.filter((c) => c.id !== id));
      showToast('Customer removed.');
    },
    [showToast]
  );

  // Upload sync handler
  const handleSyncRows = useCallback(
    async (rows: UploadPreviewRow[]) => {
      const res = await api.syncUploadRows(rows);
      setCustomers(res.customers);
      const paymentsDetected = res.paymentsDetected ?? 0;
      showToast(
        `Synced ${res.added} new and ${res.updated} updated customers${
          paymentsDetected > 0 ? ` (${paymentsDetected} payment detected)` : ''
        }${res.unchanged > 0 ? ` · ${res.unchanged} unchanged skipped` : ''}.`
      );
      return {
        added: res.added,
        updated: res.updated,
        unchanged: res.unchanged ?? 0,
        skipped: res.skipped,
        paymentsDetected,
      };
    },
    [showToast]
  );

  // Employee CRUD handlers
  const handleCreateEmployee = useCallback(
    async (payload: Parameters<typeof api.createEmployee>[0]) => {
      const res = await api.createEmployee(payload);
      setEmployees((prev) => [...prev, res.employee]);
      showToast(`Employee ${res.employee.name} created.`);
    },
    [showToast]
  );

  const handleUpdateEmployee = useCallback(
    async (id: string, payload: Parameters<typeof api.updateEmployee>[1]) => {
      const res = await api.updateEmployee(id, payload);
      setEmployees((prev) => prev.map((e) => (e.id === res.employee.id ? res.employee : e)));
      if (employee && res.employee.id === employee.id) {
        setEmployee(res.employee);
      }
      showToast(`Permissions updated for ${res.employee.name}.`);
    },
    [employee, showToast]
  );

  const handleDeleteEmployee = useCallback(
    async (id: string) => {
      await api.deleteEmployee(id);
      setEmployees((prev) => prev.filter((e) => e.id !== id));
      showToast('Employee removed.');
    },
    [showToast]
  );

  // PON & Area handlers
  const handleCreatePon = useCallback(
    async (payload: { name: string; description?: string }) => {
      const res = await api.createPon(payload);
      setPons((prev) => [...prev, res.pon]);
      showToast(`PON "${res.pon.name}" created.`);
    },
    [showToast]
  );

  const handleUpdatePon = useCallback(
    async (id: string, payload: { name: string; description?: string }) => {
      const res = await api.updatePon(id, payload);
      setPons((prev) => prev.map((p) => (p.id === res.pon.id ? res.pon : p)));
      showToast(`PON "${res.pon.name}" updated.`);
    },
    [showToast]
  );

  const handleDeletePon = useCallback(
    async (id: string) => {
      const res = await api.deletePon(id);
      setPons((prev) => prev.filter((p) => p.id !== id));
      setAreas(res.areas);
      setCustomers(res.customers);
      showToast('PON deleted.');
    },
    [showToast]
  );

  const handleCreateArea = useCallback(
    async (payload: { ponId: string; name: string }) => {
      const res = await api.createArea(payload);
      setAreas((prev) => [...prev, res.area]);
      showToast(`Area "${res.area.name}" created.`);
    },
    [showToast]
  );

  const handleUpdateArea = useCallback(
    async (id: string, payload: { ponId: string; name: string }) => {
      const res = await api.updateArea(id, payload);
      setAreas((prev) => prev.map((a) => (a.id === res.area.id ? res.area : a)));
      if (res.customers) {
        setCustomers(res.customers);
      }
      showToast(`Area "${res.area.name}" updated.`);
    },
    [showToast]
  );

  const handleDeleteArea = useCallback(
    async (id: string) => {
      const res = await api.deleteArea(id);
      setAreas((prev) => prev.filter((a) => a.id !== id));
      setCustomers(res.customers);
      showToast('Area removed.');
    },
    [showToast]
  );

  const handleAssignCustomersToPon = useCallback(
    async (payload: {
      customerIds: string[];
      ponId: string;
      area?: string;
      tjNumber?: string;
    }) => {
      const res = await api.assignCustomersToPon(payload);
      setCustomers(res.customers);
      showToast(`Updated PON/Area/TJ tag for ${res.updatedCount} customer(s).`);
    },
    [showToast]
  );

  if (authLoading) {
    return (
      <div className="portal-canvas min-h-screen flex items-center justify-center p-6">
        <div className="glass-panel rounded-2xl px-8 py-6 text-sm font-semibold text-slate-700 dark:text-slate-300">
          Loading SpeedNet Rupsha Billing Portal...
        </div>
      </div>
    );
  }

  if (!employee) {
    return (
      <>
        <LoginPage
          needsSetup={needsSetup}
          sheetsWarning={sheetsWarning}
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((d) => !d)}
          onAuthSuccess={handleAuthSuccess}
        />
        <OfflineIndicator />
      </>
    );
  }

  const canAccessActive = employee.permissions[activeSection];

  return (
    <div className="portal-canvas min-h-screen flex text-slate-900 dark:text-slate-100">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={selectSection}
        employee={employee}
        alertCount={alertCount}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <HeaderBar
          activeSection={activeSection}
          employee={employee}
          darkMode={darkMode}
          refreshing={refreshing}
          onToggleTheme={() => setDarkMode((d) => !d)}
          onRefresh={() => void loadPortalData(true)}
          onLogout={() => void handleLogout()}
          onOpenMobileMenu={() => setMobileNavOpen(true)}
        />

        <main className="flex-1 px-3.5 py-4 pb-28 sm:p-6 sm:pb-28 lg:px-6 lg:py-5 lg:pb-8 max-w-[1440px] w-full mx-auto">
          {!canAccessActive ? (
            <div className="glass-panel rounded-2xl p-10 text-center">
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                Access Restricted
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                Your employee role does not have permission to view this section. Contact Admin.
              </p>
            </div>
          ) : (
            <>
              {activeSection === 'dashboard' && (
                <DashboardView
                  customers={customers}
                  receipts={receipts}
                  pons={pons}
                  areas={areas}
                  mikrotikSessions={mikrotikSessions}
                  oltOnus={oltOnus}
                  referenceDate={referenceDate}
                  onOpenWhatsApp={setWhatsAppPayload}
                  onNavigateDueBucket={(bucket) => {
                    if (employee.permissions.dueAlert) {
                      setDueBucketFilter(bucket);
                      setActiveSection('dueAlert');
                    }
                  }}
                />
              )}

              {activeSection === 'dueAlert' && (
                <DueAlertView
                  key={dueBucketFilter}
                  customers={customers}
                  pons={pons}
                  areas={areas}
                  referenceDate={referenceDate}
                  initialBucket={dueBucketFilter}
                  onOpenWhatsApp={setWhatsAppPayload}
                  onOpenDiscord={
                    employee.permissions.discord
                      ? () => setActiveSection('discord')
                      : undefined
                  }
                />
              )}

              {activeSection === 'paidCustomers' && (
                <PaidCustomersView
                  customers={customers}
                  receipts={receipts}
                  pons={pons}
                  areas={areas}
                  referenceDate={referenceDate}
                  onRefresh={() => void loadPortalData(true)}
                  onOpenInvoice={setActiveInvoice}
                  onOpenWhatsApp={setWhatsAppPayload}
                />
              )}

              {activeSection === 'customers' && (
                <CustomersView
                  customers={customers}
                  pons={pons}
                  areas={areas}
                  mikrotikSessions={mikrotikSessions}
                  oltOnus={oltOnus}
                  referenceDate={referenceDate}
                  onCreateCustomer={handleCreateCustomer}
                  onUpdateCustomer={handleUpdateCustomer}
                  onDeleteCustomer={handleDeleteCustomer}
                  onOpenWhatsApp={setWhatsAppPayload}
                />
              )}

              {activeSection === 'pon' && (
                <PonView
                  pons={pons}
                  areas={areas}
                  customers={customers}
                  mikrotikSessions={mikrotikSessions}
                  oltOnus={oltOnus}
                  referenceDate={referenceDate}
                  loading={refreshing}
                  onCreatePon={handleCreatePon}
                  onUpdatePon={handleUpdatePon}
                  onDeletePon={handleDeletePon}
                  onCreateArea={handleCreateArea}
                  onUpdateArea={handleUpdateArea}
                  onDeleteArea={handleDeleteArea}
                  onAssignCustomers={handleAssignCustomersToPon}
                  onOpenWhatsApp={setWhatsAppPayload}
                />
              )}

              {activeSection === 'mikrotik' && (
                <MikrotikView
                  customers={customers}
                  referenceDate={referenceDate}
                  onSessionsChange={setMikrotikSessions}
                />
              )}

              {activeSection === 'olt' && (
                <OltView customers={customers} onOnusChange={setOltOnus} />
              )}

              {activeSection === 'dataUpload' && (
                <DataUploadView
                  customers={customers}
                  referenceDate={referenceDate}
                  onSyncRows={handleSyncRows}
                  onOpenAppsScript={
                    employee.permissions.appsScript
                      ? () => setActiveSection('appsScript')
                      : undefined
                  }
                />
              )}

              {activeSection === 'appsScript' && (
                <AppsScriptView
                  customerCount={customers.length}
                  receiptCount={receipts.length}
                  employeeCount={employees.length}
                  onDataSynced={() => loadPortalData(true)}
                />
              )}

              {activeSection === 'discord' && (
                <DiscordView customers={customers} referenceDate={referenceDate} />
              )}

              {activeSection === 'employees' && (
                <EmployeesView
                  employees={employees}
                  currentEmployeeId={employee.id}
                  onCreateEmployee={handleCreateEmployee}
                  onUpdateEmployee={handleUpdateEmployee}
                  onDeleteEmployee={handleDeleteEmployee}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Shared Modals */}
      <WhatsAppModal payload={whatsAppPayload} onClose={() => setWhatsAppPayload(null)} />
      <InvoiceModal
        receipt={activeInvoice}
        onClose={() => setActiveInvoice(null)}
        onOpenWhatsApp={setWhatsAppPayload}
      />

      {/* Mobile App Bottom Navigation */}
      <MobileBottomNav
        activeSection={activeSection}
        employee={employee}
        alertCount={alertCount}
        onSelectSection={selectSection}
        onOpenDrawer={() => setMobileNavOpen(true)}
      />

      <OfflineIndicator />

      {/* Toast Feedback */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-24 lg:bottom-5 left-4 right-4 sm:left-auto sm:right-5 z-50 glass-panel rounded-xl px-4 py-3 text-xs sm:text-sm font-bold text-emerald-800 dark:text-emerald-300 shadow-xl border-emerald-500/40 no-print"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
