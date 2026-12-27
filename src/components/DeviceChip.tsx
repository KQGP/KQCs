'use client';
import { Cpu, Unplug } from 'lucide-react';
import { useLang } from './Lang';
import { useDevice } from '@/lib/device';

/** Small status box in the sidebar for the ESP32 card display. */
export default function DeviceChip() {
  const { t } = useLang();
  const d = useDevice();
  if (d.status === 'unsupported') return <p className="px-3 py-2 text-[11px] leading-snug text-white/40">{t('Coupon display: use Chrome or Edge on a PC to connect one.', 'شاشة القسيمة: استخدم Chrome أو Edge على الكمبيوتر للاتصال.')}</p>;
  return (
    <div className="mx-1 mb-1 rounded-xl bg-white/5 p-2 text-xs text-white/80">
      <div className="flex items-center gap-2 font-semibold"><Cpu size={14} className={d.status === 'ready' ? 'text-emerald-300' : 'text-white/40'} />
        {d.status === 'ready' ? t('Coupon display connected', 'شاشة القسيمة متصلة') : d.status === 'connecting' ? t('Connecting…', 'جارٍ الاتصال…') : t('Coupon display', 'شاشة القسيمة')}</div>
      {d.status === 'ready' && <button className="mt-2 inline-flex items-center gap-1 text-white/60 hover:text-white" onClick={() => d.disconnect()}><Unplug size={12} />{t('Disconnect', 'قطع الاتصال')}</button>}
      {d.status === 'disconnected' && d.canBle && <button className="btn btn-sm mt-2 w-full" onClick={() => d.connectBle()}>{t('Connect by Bluetooth', 'توصيل بالبلوتوث')}</button>}
      {d.status === 'disconnected' && d.canUsb && <button className="btn btn-sm mt-2 w-full" onClick={() => d.connect()}>{t('Connect by USB', 'توصيل بكابل USB')}</button>}
      {d.error && <p className="mt-2 text-[11px] text-amber-300">{d.error}</p>}
    </div>
  );
}
