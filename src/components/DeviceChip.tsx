'use client';
import { useEffect, useState } from 'react';
import { Cpu, Nfc, Settings2, Unplug } from 'lucide-react';
import { useLang } from './Lang';
import { BusyButton, Field, Modal, useUI } from './ui';
import { useDevice, type DisplayConfig } from '@/lib/device';
import { buildFrame } from '@/lib/cardframe';

const SAMPLE = { url: `https://kqcs.example.com/pass/${'a'.repeat(150)}`, org: 'GT Hotel', guest: 'Mohammed Al-Harbi', room: 'Room 1204', balance: '75.00', expiresAt: '20 Dec 2026' };

/** Fix the display without re-flashing: driver chip, colours, rotation, mirroring. */
function DisplaySetup({ onClose }: { onClose: () => void }) {
  const { t } = useLang();
  const { toast } = useUI();
  const d = useDevice();
  const [c, setC] = useState<DisplayConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState('');
  useEffect(() => { d.getConfig().then(setC).catch(() => setC({ panel: 'st7789', invert: -1, rgb: false, rot: 0, mirror: false })); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (d.info) { try { setPreview(buildFrame(SAMPLE, d.info.w, d.info.h).preview); } catch { /* ignore */ } } }, [d.info]);
  const run = async (fn: () => Promise<unknown>, ok?: string) => { setBusy(true); try { await fn(); if (ok) toast(ok); } catch (e) { toast(e instanceof Error ? e.message : 'Display error', 'bad'); } setBusy(false); };

  const handleClose = () => {
    void d.clear();
    onClose();
  };

  return (
    <Modal wide title={t('Display setup', 'إعداد الشاشة')} onClose={handleClose}>
      {!c ? <p className="text-sm">…</p> : (
        <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
          <div className="space-y-3">
            <p className="text-sm text-ink/70">{t('Press “Show test pattern”, then change the settings until the big F reads normally and the colours match their letters.', 'اضغط "عرض اختبار الشاشة" ثم غيّر الإعدادات حتى يظهر الحرف F بشكل طبيعي وتطابق الألوان حروفها.')}</p>
            <Field label={t('Display chip', 'شريحة الشاشة')}>
              <select className="input" value={c.panel} onChange={(e) => setC({ ...c, panel: e.target.value as DisplayConfig['panel'] })}>
                <option value="st7789">ST7789 ({t('newer boards, usually two USB ports', 'اللوحات الأحدث غالباً بمنفذي USB')})</option><option value="ili9341">ILI9341 ({t('older boards', 'اللوحات الأقدم')})</option>
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('Colours inverted', 'عكس الألوان')}>
                <select className="input" value={c.invert} onChange={(e) => setC({ ...c, invert: Number(e.target.value) as DisplayConfig['invert'] })}>
                  <option value={-1}>{t('Automatic', 'تلقائي')}</option><option value={1}>{t('On', 'تشغيل')}</option><option value={0}>{t('Off', 'إيقاف')}</option>
                </select>
              </Field>
              <Field label={t('Rotation', 'الاتجاه')}>
                <select className="input" value={c.rot} onChange={(e) => setC({ ...c, rot: Number(e.target.value) as DisplayConfig['rot'] })}>
                  <option value={0}>{t('Upright', 'عمودي')}</option><option value={1}>90°</option><option value={2}>{t('Upside down', 'مقلوب')}</option><option value={3}>270°</option>
                </select>
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-brand" checked={c.mirror} onChange={(e) => setC({ ...c, mirror: e.target.checked })} />{t('Mirror the picture (fixes reversed letters)', 'عكس الصورة (يصلح الحروف المعكوسة)')}</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-brand" checked={c.rgb} onChange={(e) => setC({ ...c, rgb: e.target.checked })} />{t('Swap red and blue', 'تبديل الأحمر والأزرق')}</label>
            <div className="flex flex-wrap gap-2 pt-1">
              <button className="btn-ghost" disabled={busy} onClick={() => run(() => d.test())}>{t('Show test pattern', 'عرض اختبار الشاشة')}</button>
              <button className="btn-ghost" disabled={busy} onClick={() => run(() => d.show(SAMPLE, { writeNfc: false }), t('Sample card shown.', 'تم عرض بطاقة تجريبية.'))}>{t('Show sample card', 'عرض بطاقة تجريبية')}</button>
              <BusyButton busy={busy} onClick={() => run(() => d.configure(c), t('Saved. The display restarted.', 'تم الحفظ وأُعيد تشغيل الشاشة.'))}>{t('Save and restart display', 'حفظ وإعادة تشغيل الشاشة')}</BusyButton>
            </div>
          </div>
          <div className="text-center">
            <div className="mb-1 text-xs font-semibold text-ink/60">{t('What a card should look like', 'شكل البطاقة المطلوب')}</div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {preview && <img src={preview} alt="" className="mx-auto w-40 rounded-lg border border-ink/20" />}
            {d.info && <div className="mt-1 text-[11px] text-ink/50">{d.info.w}×{d.info.h}{d.info.panel ? ` · ${d.info.panel}` : ''}</div>}
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Small status box in the sidebar for the ESP32 card display. */
export default function DeviceChip() {
  const { t } = useLang();
  const d = useDevice();
  const [setup, setSetup] = useState(false);
  if (d.status === 'unsupported') return <p className="px-3 py-2 text-[11px] leading-snug text-white/40">{t('Card display: use Chrome or Edge on a PC to connect one.', 'شاشة البطاقة: استخدم Chrome أو Edge على الكمبيوتر للاتصال.')}</p>;
  return (
    <div className="mx-1 mb-1 rounded-xl bg-white/5 p-2 text-xs text-white/80">
      <div className="flex items-center gap-2 font-semibold"><Cpu size={14} className={d.status === 'ready' ? 'text-emerald-300' : 'text-white/40'} />
        {d.status === 'ready' ? t('Card display connected', 'شاشة البطاقة متصلة') : d.status === 'connecting' ? t('Connecting…', 'جارٍ الاتصال…') : t('Card display', 'شاشة البطاقة')}</div>
      {d.status === 'ready' && d.info && (<>
        <div className="mt-1 flex items-center gap-2 text-white/60">v{d.info.fw} · {d.info.w}×{d.info.h}{d.info.nfc && <span className="inline-flex items-center gap-1"><Nfc size={12} />NFC</span>}</div>
        <label className="mt-2 flex items-center gap-2"><input type="checkbox" className="h-3.5 w-3.5 accent-emerald-400" checked={d.autoShow} onChange={(e) => d.setAutoShow(e.target.checked)} />{t('Show selected cards automatically', 'عرض البطاقة المحددة تلقائياً')}</label>
        <div className="mt-2 flex gap-3">
          <button className="inline-flex items-center gap-1 text-white/70 hover:text-white" onClick={() => setSetup(true)}><Settings2 size={12} />{t('Display setup', 'إعداد الشاشة')}</button>
          <button className="inline-flex items-center gap-1 text-white/60 hover:text-white" onClick={() => d.disconnect()}><Unplug size={12} />{t('Disconnect', 'قطع الاتصال')}</button>
        </div>
      </>)}
      {d.status === 'disconnected' && (<>
        <button className="btn btn-sm mt-2 w-full" onClick={() => d.connect()}>{t('Connect display', 'توصيل الشاشة')}</button>
        <button className="mt-1 w-full text-center text-[11px] text-white/50 underline" onClick={() => d.connect(true)}>{t('My device is not listed', 'جهازي غير ظاهر')}</button>
        <p className="mt-1.5 hidden text-[11px] text-white/40 [@media(min-height:860px)]:block">{t('Once approved, it connects by itself whenever it is plugged in.', 'بعد الموافقة مرة واحدة يتصل تلقائياً عند توصيله.')}</p>
      </>)}
      {d.error && <p className="mt-2 text-[11px] text-amber-300">{d.error}</p>}
      {setup && <DisplaySetup onClose={() => setSetup(false)} />}
    </div>
  );
}
