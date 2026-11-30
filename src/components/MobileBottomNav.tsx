import {
  AlertTriangle,
  BadgeCheck,
  CreditCard,
  LayoutDashboard,
  Menu,
} from 'lucide-react';
import type { EmployeePublic, NavSection } from '../types/portal';

interface MobileBottomNavProps {
  activeSection: NavSection;
  employee: EmployeePublic;
  alertCount: number;
  onSelectSection: (section: NavSection) => void;
  onOpenDrawer: () => void;
}

export function MobileBottomNav({
  activeSection,
  employee,
  alertCount,
  onSelectSection,
  onOpenDrawer,
}: MobileBottomNavProps) {
  const isDrawerSection =
    activeSection === 'customers' ||
    activeSection === 'dataUpload' ||
    activeSection === 'appsScript' ||
    activeSection === 'discord' ||
    activeSection === 'employees';

  return (
    <div className="lg:hidden fixed bottom-0 inset-x-0 z-40 px-3 pb-[max(0.65rem,env(safe-area-inset-bottom))] pointer-events-none no-print">
      <nav
        aria-label="Mobile app navigation"
        className="glass-bottom-nav pointer-events-auto rounded-2xl px-1.5 py-1.5 max-w-md mx-auto"
      >
        <div className="grid grid-cols-5 items-end">
          {employee.permissions.dashboard ? (
            <button
              type="button"
              onClick={() => onSelectSection('dashboard')}
              aria-current={activeSection === 'dashboard' ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl transition-all active:scale-95 ${
                activeSection === 'dashboard'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold'
                  : 'text-slate-600 dark:text-slate-400 font-medium'
              }`}
            >
              <LayoutDashboard className="h-5 w-5" />
              <span className="text-[10px] leading-tight">Home</span>
            </button>
          ) : (
            <div />
          )}

          {employee.permissions.dueAlert ? (
            <button
              type="button"
              onClick={() => onSelectSection('dueAlert')}
              aria-current={activeSection === 'dueAlert' ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl transition-all active:scale-95 ${
                activeSection === 'dueAlert'
                  ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300 font-bold'
                  : 'text-slate-600 dark:text-slate-400 font-medium'
              }`}
            >
              <div className="relative">
                <AlertTriangle className="h-5 w-5" />
                {alertCount > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white font-mono-num text-[9px] font-bold flex items-center justify-center shadow-xs">
                    {alertCount > 99 ? '99+' : alertCount}
                  </span>
                )}
              </div>
              <span className="text-[10px] leading-tight">Due Alert</span>
            </button>
          ) : (
            <div />
          )}

          {employee.permissions.accounts ? (
            <button
              type="button"
              onClick={() => onSelectSection('accounts')}
              aria-current={activeSection === 'accounts' ? 'page' : undefined}
              className="flex flex-col items-center justify-center -mt-5 active:scale-95 transition-transform"
            >
              <span
                className={`flex h-12 w-12 items-center justify-center rounded-2xl shadow-xl shadow-emerald-600/35 transition-all ${
                  activeSection === 'accounts'
                    ? 'bg-gradient-to-br from-emerald-500 to-teal-600 text-white ring-4 ring-emerald-500/30'
                    : 'bg-gradient-to-br from-emerald-500 via-teal-500 to-cyan-600 text-white'
                }`}
              >
                <CreditCard className="h-5 w-5" />
              </span>
              <span
                className={`text-[10px] mt-1 leading-tight ${
                  activeSection === 'accounts'
                    ? 'text-emerald-700 dark:text-emerald-300 font-bold'
                    : 'text-slate-700 dark:text-slate-300 font-semibold'
                }`}
              >
                Receive
              </span>
            </button>
          ) : (
            <div />
          )}

          {employee.permissions.paidCustomers ? (
            <button
              type="button"
              onClick={() => onSelectSection('paidCustomers')}
              aria-current={activeSection === 'paidCustomers' ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl transition-all active:scale-95 ${
                activeSection === 'paidCustomers'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold'
                  : 'text-slate-600 dark:text-slate-400 font-medium'
              }`}
            >
              <BadgeCheck className="h-5 w-5" />
              <span className="text-[10px] leading-tight">Paid</span>
            </button>
          ) : (
            <div />
          )}

          <button
            type="button"
            onClick={onOpenDrawer}
            aria-label="More sections menu"
            className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl transition-all active:scale-95 ${
              isDrawerSection
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold'
                : 'text-slate-600 dark:text-slate-400 font-medium'
            }`}
          >
            <Menu className="h-5 w-5" />
            <span className="text-[10px] leading-tight">More</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
