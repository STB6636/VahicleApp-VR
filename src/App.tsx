import React from 'react';
import { BrowserRouter, HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { queryClient } from '@/lib/queryClient';
import { getAppRouterConfig } from '@/lib/routerMode';
import { ToastContainer } from '@/components/common/ToastContainer';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { PortalOnlyGuard } from '@/components/auth/PortalOnlyGuard';
import { VehicleShell } from '@/components/layout/VehicleShell';
import { SsoCallbackPage } from '@/pages/SsoCallbackPage';
import { PortalAccessBlockedPage } from '@/pages/PortalAccessBlockedPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { VehiclesPage } from '@/pages/VehiclesPage';
import { ActivitiesPage } from '@/pages/ActivitiesPage';
import { ReportForm12Page } from '@/pages/ReportForm12Page';
import { ReportForm6Page } from '@/pages/ReportForm6Page';
import { SettingsPage } from '@/pages/SettingsPage';
import { PrintVehiclesRegistryPage } from '@/pages/print/PrintVehiclesRegistryPage';
import { PrintForm12Page } from '@/pages/print/PrintForm12Page';
import { PrintForm6Page } from '@/pages/print/PrintForm6Page';

function DynamicRouter({ children }: { children: React.ReactNode }) {
  const { mode, basename } = getAppRouterConfig();
  if (mode === 'browser') {
    return <BrowserRouter basename={basename}>{children}</BrowserRouter>;
  }
  return <HashRouter>{children}</HashRouter>;
}

export function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <DynamicRouter>
          <Routes>
            {/* Public SSO Handshake & Portal-Only Lock Screen (NO standalone login form) */}
            <Route path="/sso-callback" element={<SsoCallbackPage />} />
            <Route path="/portal-required" element={<PortalAccessBlockedPage />} />

            {/* Protected App Routes — strictly require verified Portal SSO-VR session */}
            <Route
              element={
                <PortalOnlyGuard>
                  <VehicleShell />
                </PortalOnlyGuard>
              }
            >
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/vehicles" element={<VehiclesPage />} />
              <Route path="/activities" element={<ActivitiesPage />} />
              <Route path="/reports" element={<Navigate to="/reports/form-1-2" replace />} />
              <Route path="/reports/form-1-2" element={<ReportForm12Page />} />
              <Route path="/reports/form-6" element={<ReportForm6Page />} />
              <Route
                path="/settings"
                element={
                  <PortalOnlyGuard requireSuperAdmin>
                    <SettingsPage />
                  </PortalOnlyGuard>
                }
              />
            </Route>

            {/* Standalone Full-Screen Print Routes (outside VehicleShell so no sidebar/topbar appears) */}
            <Route
              path="/print/vehicles-registry"
              element={
                <PortalOnlyGuard>
                  <PrintVehiclesRegistryPage />
                </PortalOnlyGuard>
              }
            />
            <Route
              path="/print/form-1-2"
              element={
                <PortalOnlyGuard>
                  <PrintForm12Page />
                </PortalOnlyGuard>
              }
            />
            <Route
              path="/print/form-12"
              element={
                <PortalOnlyGuard>
                  <PrintForm12Page />
                </PortalOnlyGuard>
              }
            />
            <Route
              path="/print/form-6/:vehicleId"
              element={
                <PortalOnlyGuard>
                  <PrintForm6Page />
                </PortalOnlyGuard>
              }
            />

            {/* Direct root or unknown routes pass through PortalOnlyGuard */}
            <Route
              path="/"
              element={
                <PortalOnlyGuard>
                  <Navigate to="/dashboard" replace />
                </PortalOnlyGuard>
              }
            />
            <Route
              path="*"
              element={
                <PortalOnlyGuard>
                  <Navigate to="/dashboard" replace />
                </PortalOnlyGuard>
              }
            />
          </Routes>
          <ToastContainer />
          <ConfirmDialog />
        </DynamicRouter>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

export default App;
