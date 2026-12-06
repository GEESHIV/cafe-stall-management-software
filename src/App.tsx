import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { AuthProvider, useAuth } from "@/lib/auth";
import { ToastProvider } from "@/components/Toast";
import { DashboardLayout } from "@/components/DashboardLayout";
import { LoginPage } from "@/pages/LoginPage";
import { OrdersList } from "@/pages/OrdersList";
import { OwnerOverview } from "@/pages/owner/OwnerOverview";
import { OwnerMenu } from "@/pages/owner/OwnerMenu";
import { OwnerStaff } from "@/pages/owner/OwnerStaff";
import { OwnerReports, OwnerInventory } from "@/pages/owner/OwnerReports";
import { OwnerSettings } from "@/pages/owner/OwnerSettings";
import { WaiterTables, WaiterBills } from "@/pages/waiter/WaiterDashboard";
import { KitchenDashboard } from "@/pages/kitchen/KitchenDashboard";
import { CustomerOrdering, OrderTracking } from "@/pages/customer/CustomerOrdering";
import type { Role } from "@/types";

function RequireAuth({ allow, children }: { allow: Role[]; children: ReactNode }) {
  const { session, staff, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return <div className="flex min-h-screen items-center justify-center bg-stone-100"><p className="text-stone-400">Loading…</p></div>;
  }
  if (!session || !staff) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }
  if (!allow.includes(staff.role)) {
    return <Navigate to="/" replace />;
  }
  return <DashboardLayout>{children}</DashboardLayout>;
}

function RoleHome() {
  const { staff } = useAuth();
  if (!staff) return <Navigate to="/login" replace />;
  switch (staff.role) {
    case "owner": return <OwnerOverview />;
    case "waiter": return <WaiterTables />;
    case "kitchen": return <KitchenDashboard />;
    default: return <Navigate to="/login" replace />;
  }
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <Routes>
            {/* Public customer routes */}
            <Route path="/order/:slug" element={<CustomerOrdering />} />
            <Route path="/track/:orderId/:token" element={<OrderTracking />} />
            {/* Legacy per-table QR links route to the restaurant menu via table lookup is gone;
                old QR codes should be replaced with the single menu QR from Settings. */}
            <Route path="/menu/:tableId" element={<CustomerOrdering />} />

            {/* Login */}
            <Route path="/login" element={<LoginPage />} />

            {/* Authenticated routes */}
            <Route path="/" element={<RequireAuth allow={["owner", "waiter", "kitchen"]}><RoleHome /></RequireAuth>} />
            <Route path="/menu" element={<RequireAuth allow={["owner"]}><OwnerMenu /></RequireAuth>} />
            <Route path="/orders" element={<RequireAuth allow={["owner", "waiter", "kitchen"]}><OrdersList title="Orders" /></RequireAuth>} />
            <Route path="/staff" element={<RequireAuth allow={["owner"]}><OwnerStaff /></RequireAuth>} />
            <Route path="/reports" element={<RequireAuth allow={["owner"]}><OwnerReports /></RequireAuth>} />
            <Route path="/inventory" element={<RequireAuth allow={["owner"]}><OwnerInventory /></RequireAuth>} />
            <Route path="/settings" element={<RequireAuth allow={["owner"]}><OwnerSettings /></RequireAuth>} />
            <Route path="/bills" element={<RequireAuth allow={["waiter"]}><WaiterBills /></RequireAuth>} />

            {/* Fallback */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
