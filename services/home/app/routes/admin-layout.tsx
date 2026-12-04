import { Outlet } from 'react-router';
import { AdminShell } from '../admin-shell';

export default function AdminLayout() {
  return <AdminShell><Outlet /></AdminShell>;
}
