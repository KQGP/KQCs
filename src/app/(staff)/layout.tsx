import AppShell from '@/components/AppShell';
import { DeviceProvider } from '@/lib/device';

export default function StaffLayout({ children }: { children: React.ReactNode }) {
  return <DeviceProvider><AppShell>{children}</AppShell></DeviceProvider>;
}
