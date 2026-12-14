'use client';
import { Cpu, Nfc, Unplug } from 'lucide-react';
import { useLang } from './Lang';
import { useDevice } from '@/lib/device';

/** Small status box in the sidebar for the ESP32 card display. */
export default function DeviceChip() {
  const { t } = useLang();
  const d = useDevice();
  if (d.status === 'unsupported') return <p className="px-3 py-2 text-[11px] leading-snug text-white/40">{t('Card display: use Chrome or Edge on a PC to connect one.', 'شاشة البطاقة: استخدم Chrome أو Edge على الكمبيوتر للاتصال.')}</p>;
  return (
    <div className="mx-1 mb-2 rounded-xl bg-white/5 p-3 text-xs text-white/80">
      <div className="flex items-center gap-2 font-semibold"><Cpu size={14} className={d.status === 'ready' ? 'text-emerald-300' : 'text-white/40'} />
        {d.status === 'ready' ? t('Card display connected', 'شاشة البطاقة متصلة') : d.status === 'connecting' ? t('Connecting…', 'جارٍ الاتصال…') : t('Card display', 'شاشة البطاقة')}</div>
      {d.status === 'ready' && d.info && (<>
        <div className="mt-1 flex items-center gap-2 text-white/60">v{d.info.fw}{d.info.nfc && <span className="inline-flex items-center gap-1"><Nfc size={12} />NFC</span>}</div>
        <label className="mt-2 flex items-center gap-2"><input type="checkbox" className="h-3.5 w-3.5 accent-emerald-400" checked={d.autoShow} onChange={(e) => d.setAutoShow(e.target.checked)} />{t('Show selected cards automatically', 'عرض البطاقة المحددة تلقائياً')}</label>
        <button className="mt-2 inline-flex items-center gap-1 text-white/60 hover:text-white" onClick={() => d.disconnect()}><Unplug size={12} />{t('Disconnect', 'قطع الاتصال')}</button>
      </>)}
      {d.status === 'disconnected' && (<>
        <button className="btn btn-sm mt-2 w-full" onClick={() => d.connect()}>{t('Connect display', 'توصيل الشاشة')}</button>
        <button className="mt-1.5 w-full text-center text-[11px] text-white/50 underline" onClick={() => d.connect(true)}>{t('My device is not listed', 'جهازي غير ظاهر')}</button>
        <p className="mt-1.5 text-[11px] text-white/40">{t('Once approved, it connects by itself whenever it is plugged in.', 'بعد الموافقة مرة واحدة يتصل تلقائياً عند توصيله.')}</p>
      </>)}
      {d.error && <p className="mt-2 text-[11px] text-amber-300">{d.error}</p>}
    </div>
  );
}
