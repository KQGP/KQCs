'use client';
import { useEffect, useState } from 'react';
import { Copy, Download, Monitor, Send, Share2 } from 'lucide-react';
import { useDevice } from '@/lib/device';
import { useLang } from './Lang';
import { BusyButton, useUI } from './ui';
import { api } from '@/lib/client';
import { cleanEmail, isEmail, normalizePhone } from '@/lib/contact';
import { cardLabel } from '@/lib/card-no';

export type SendTarget = { cardNo: number; id: string; token: string; url: string; guest: string; balance: string; expiresAt: string; phone: string | null; email: string | null; room?: string };

/** Send the guest their QR + link: WhatsApp (opens with the message ready) and/or email (sent automatically with the QR attached). */
export default function SendPanel({ target, org, emailEnabled, onSaved }: { target: SendTarget; org: string; emailEnabled: boolean; onSaved?: () => void }) {
  const { t } = useLang();
  const { toast } = useUI();
  const dev = useDevice();
  const [phone, setPhone] = useState(target.phone ?? '');
  const [email, setEmail] = useState(target.email ?? '');
  const [save, setSave] = useState(true);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const qrPath = `/api/passes/${target.token}/qr`;

  useEffect(() => { setPhone(target.phone ?? ''); setEmail(target.email ?? ''); }, [target.id, target.phone, target.email]);
  // Load the QR image up front so "Share image" can run straight from the tap (browsers require that).
  useEffect(() => {
    let live = true; setFile(null);
    fetch(qrPath).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (live && b) setFile(new File([b], 'kqcs-coupon-qr.png', { type: 'image/png' })); }).catch(() => {});
    return () => { live = false; };
  }, [qrPath]);

  const when = (loc: string) => new Date(target.expiresAt).toLocaleString(loc, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' });
  const message = `${org}\nHello ${target.guest}, your coupon is ready.\nمرحباً ${target.guest}، قسيمتك جاهزة.\n\nCard / القسيمة: ${cardLabel(target.cardNo)}\nBalance / الرصيد: ${target.balance} SAR\nValid until / صالحة حتى: ${when('en-GB')}\n\n${target.url}`;

  const p = phone.trim() ? normalizePhone(phone) : null;
  const e = cleanEmail(email);
  const changed = (p ?? null) !== (target.phone ?? null) || (e || null) !== (target.email ?? null);
  const canShare = typeof navigator !== 'undefined' && !!file && !!navigator.canShare && navigator.canShare({ files: [file] });

  function send() {
    if (!phone.trim() && !e) return toast(t('Enter a WhatsApp number or an email first.', 'أدخل رقم واتساب أو بريداً إلكترونياً أولاً.'), 'bad');
    if (phone.trim() && !p) return toast(t('That WhatsApp number does not look valid.', 'رقم الواتساب غير صحيح.'), 'bad');
    if (e && !isEmail(e)) return toast(t('That email address does not look valid.', 'البريد الإلكتروني غير صحيح.'), 'bad');
    // Open WhatsApp first, straight from the tap, so the browser does not block the new window.
    if (p) window.open(`https://wa.me/${p}?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
    // Without server email, open the message ready in this device's mail app, the same way as WhatsApp.
    if (e && !emailEnabled) window.location.href = `mailto:${encodeURIComponent(e).replace('%40', '@')}?subject=${encodeURIComponent(`${org} · ${cardLabel(target.cardNo)}`)}&body=${encodeURIComponent(message)}`;
    void deliver(p, e || null);
  }

  async function deliver(pp: string | null, ee: string | null) {
    setBusy(true);
    if (save && changed) {
      const r = await api('/api/passes/contact', { body: { id: target.id, phone: phone.trim() ? phone : '', email } });
      r.ok ? onSaved?.() : toast(r.data.error, 'bad');
    }
    if (pp) void api('/api/passes/send', { body: { id: target.id, channel: 'whatsapp', to: pp } });
    if (ee && !emailEnabled) {
      void api('/api/passes/send', { body: { id: target.id, channel: 'email_app', to: ee } });
      toast(t('Your mail app opened. Press send there to deliver it.', 'فُتح تطبيق البريد. اضغط إرسال هناك لتسليمها.'));
    } else if (ee) {
      const r = await api('/api/passes/send', { body: { id: target.id, channel: 'email', to: ee } });
      r.ok ? toast(t(`Email sent to ${ee}`, `تم إرسال البريد إلى ${ee}`)) : toast(r.data.error, 'bad');
    } else if (pp) toast(t('WhatsApp opened. Press send there to deliver it.', 'فُتح واتساب. اضغط إرسال هناك لتسليمها.'));
    setBusy(false);
  }

  async function showOnDisplay() {
    try {
      const r = await dev.show({ url: target.url, org, guest: target.guest, balance: target.balance, room: target.room, expiresAt: new Date(target.expiresAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Riyadh' }) });
      if (r.skipped) return;
      if (r.nfc === 'written') toast(t('Shown on the display and written to the NFC tag.', 'عُرضت على الشاشة وكُتبت على وسم NFC.'));
      else if (r.nfc === 'error' || r.nfc === 'too_long') toast(t('Shown on the display, but the NFC tag could not be written (tag was cleared).', 'عُرضت على الشاشة لكن تعذرت الكتابة على وسم NFC (تم مسحه).'), 'bad');
      else toast(t('Shown on the display.', 'عُرضت على الشاشة.'));
    } catch (e) { toast(e instanceof Error ? e.message : 'Display error', 'bad'); }
  }

  async function share() {
    if (!file) return;
    try { await navigator.share({ files: [file], text: message }); } catch (err: any) { if (err?.name !== 'AbortError') toast(t('Sharing is not available here. Use “QR image” and attach it.', 'المشاركة غير متاحة هنا. استخدم "صورة الرمز" وأرفقها.'), 'bad'); }
  }

  return (
    <div className="space-y-3 rounded-xl border border-ink/10 p-3 text-start">
      <div className="text-sm font-bold">{t('Send to the guest', 'إرسال إلى الضيف')}</div>
      <div className="grid gap-2">
        <div><label className="label">WhatsApp</label><input className="input" type="tel" inputMode="tel" dir="ltr" placeholder="05xxxxxxxx / +9665…" value={phone} onChange={(ev) => setPhone(ev.target.value)} /></div>
        <div><label className="label">{t('Email', 'البريد الإلكتروني')}</label><input className="input" type="email" dir="ltr" placeholder="guest@example.com" value={email} onChange={(ev) => setEmail(ev.target.value)} /></div>
      </div>
      {changed && <label className="flex items-center gap-2 text-xs"><input type="checkbox" className="h-4 w-4 accent-brand" checked={save} onChange={(ev) => setSave(ev.target.checked)} />{t('Save these as the guest’s contact', 'حفظها كبيانات تواصل للضيف')}</label>}
      <div className="flex flex-wrap gap-1.5 [&>*]:!px-3 [&>*]:!py-2">
        <BusyButton busy={busy} onClick={send}><Send size={16} />{t('Send', 'إرسال')}</BusyButton>
        {dev.status === 'ready' && <button type="button" className="btn-ghost" onClick={showOnDisplay}><Monitor size={16} />{t('Show on display', 'عرض على الشاشة')}</button>}
        {canShare && <button type="button" className="btn-ghost" onClick={share}><Share2 size={16} />{t('Share image', 'مشاركة الصورة')}</button>}
        <a className="btn-ghost" href={qrPath} download="kqcs-coupon-qr.png"><Download size={16} />{t('QR image', 'صورة الرمز')}</a>
        <button type="button" className="btn-ghost" onClick={() => { navigator.clipboard.writeText(target.url); toast(t('Link copied', 'تم نسخ الرابط')); }}><Copy size={16} />{t('Link', 'الرابط')}</button>
      </div>
      <p className="text-xs text-ink/50">{emailEnabled ? t('WhatsApp opens with the message ready. Email is sent automatically with the QR attached.', 'يفتح واتساب والرسالة جاهزة. يُرسل البريد تلقائياً مع صورة الرمز.') : t('WhatsApp and your mail app open with the message and link ready; the link shows the QR picture. Press send there.', 'يفتح واتساب وتطبيق البريد والرسالة والرابط جاهزان، ويعرض الرابط صورة الرمز. اضغط إرسال هناك.')}</p>
    </div>
  );
}
