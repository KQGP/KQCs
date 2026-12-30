'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Delete, Download, Flashlight, FlashlightOff, LogOut, RefreshCw, ScanLine, Search, SwitchCamera, Undo2 } from 'lucide-react';
import { useLang, LangToggle } from '@/components/Lang';
import { DateRange } from '@/components/DateRange';
import { Badge, BusyButton, Field, Skeleton, useUI } from '@/components/ui';
import { api, clearApiCache, getCached, invalidateCache, money, payNo, riyadhToday } from '@/lib/client';
import { useLive } from '@/lib/live';
import { DeviceProvider, useDevice } from '@/lib/device';
import { cardLabel } from '@/lib/card-no';

type Res = { status: 'APPROVED' | 'DECLINED'; amount: string; balanceAfter: string | null; guestName?: string; cardNo?: number; reason?: string; replay?: boolean; txId?: string; retryable?: boolean };
type Row = { id: string; at: string; guest: string; room: string; cardNo: number; amount: string; status: 'Paid' | 'Undone' | 'Declined'; reason: string | null; undoneAt: string | null; canUndo: boolean; by: string | null };
type Hist = { payable: string; totals: { purchases: number; amount: string; undone: number; declined: number }; count: number; page: number; pages: number; rows: Row[] };
type Pay = { restaurant: string; owed: string; paidTotal: string; rows: { id: string; number: number; at: string; amount: string; note: string | null }[] };

/** A random name for this device, so it can void its own earlier link. */
function tillId() {
  try {
    const id = localStorage.getItem('kqcs-till') ?? crypto.randomUUID();
    localStorage.setItem('kqcs-till', id);
    return id;
  } catch { return undefined; }
}

export default function CashierPage() {
  return <DeviceProvider><Cashier /></DeviceProvider>;
}

type Charge = { status: 'PENDING' | 'PAID' | 'CANCELLED'; amount: string; txId: string; guest: string };

function Cashier() {
  const openLink = useRef(''); // the last payment link made here
  // Leaving this screen by any route (Back, reload, closing the tab) voids an unpaid link. A paid one is unaffected.
  useEffect(() => {
    const drop = () => { if (openLink.current) void fetch(`/api/terminal/charge/${openLink.current}`, { method: 'DELETE', keepalive: true }).catch(() => {}); };
    window.addEventListener('pagehide', drop);
    return () => { window.removeEventListener('pagehide', drop); drop(); };
  }, []);
  const dev = useDevice();
  const [chargeId, setChargeId] = useState('');
  const [camOn, setCamOn] = useState(true);
  const [tap, setTap] = useState<'off' | 'sending' | 'ready' | 'failed'>('off');
  /** One "Pay" press. The camera and the display run together; whichever pays first wins. */
  const session = useRef<{ charge: Promise<string | null>; busy: boolean } | null>(null);
  const { t, lang } = useLang();
  const { confirm, toast } = useUI();
  const loc = lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB';
  const [shop, setShop] = useState<string | null>(null);
  const [who, setWho] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [login, setLogin] = useState({ id: '', username: '', pin: '', remember: true });
  const [loginBusy, setLoginBusy] = useState(false);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState<'pay' | 'history' | 'payments'>('pay');
  const [phase, setPhase] = useState<'keypad' | 'pay' | 'result'>('keypad');
  const [amount, setAmount] = useState('');
  const [res, setRes] = useState<Res | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [camReady, setCamReady] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [hasMultiCam, setHasMultiCam] = useState(false);
  const today = riyadhToday();
  const [hf, setHf] = useState({ from: today, to: today, status: 'ALL', q: '', page: 1 });
  const [hist, setHist] = useState<Hist | null>(null);
  const [pays, setPays] = useState<Pay | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const idemKey = useRef('');
  const lastToken = useRef('');
  const readerRef = useRef<HTMLDivElement | null>(null);
  const scannerRef = useRef<import('html5-qrcode').Html5Qrcode | null>(null);
  const camOpRef = useRef<Promise<void>>(Promise.resolve());
  const torchActiveRef = useRef(false);
  const doRedeemRef = useRef<(token: string) => Promise<void>>(async () => {});
  const tRef = useRef(t);

  useEffect(() => { api<{ name: string; user: string | null }>('/api/cashier/me').then((r) => { if (r.ok) { setShop(r.data.name); setWho(r.data.user); } setChecked(true); }); }, []);

  useEffect(() => { try { setCamOn(localStorage.getItem('kqcs.cam') !== '0'); } catch { /* private mode */ } }, []);
  useEffect(() => { if (!shop) { setPhase('keypad'); setChargeId(''); session.current = null; } }, [shop]);

  const beep = (ok: boolean) => {
    const ctx = audio.current; if (!ctx) return;
    const tone = (f: number, start: number, dur: number, type: OscillatorType) => {
      const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.4, ctx.currentTime + start); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
      o.start(ctx.currentTime + start); o.stop(ctx.currentTime + start + dur);
    };
    if (ok) { tone(880, 0, 0.15, 'sine'); tone(1320, 0.15, 0.3, 'sine'); } else { tone(140, 0, 0.35, 'sawtooth'); tone(110, 0.4, 0.45, 'sawtooth'); }
    navigator.vibrate?.(ok ? 100 : [200, 100, 200]);
  };

  const doRedeem = useCallback(async (token: string) => {
    lastToken.current = token;
    const ses = session.current;
    if (ses) ses.busy = true;
    setChargeId('');
    try {
      // Before charging the scanned card, close the tap link, so the customer can't also pay from their phone.
      const id = await ses?.charge;
      if (id) {
        const c = await api<Charge>(`/api/terminal/charge/${id}`, { method: 'DELETE' });
        if (c.status === 401) { setShop(null); return; }
        if (!c.ok) throw new Error('not cancelled');
        if (c.data.status === 'PAID') { settleRef.current(c.data, true); return; }
        if (ses) ses.charge = Promise.resolve(null);
        void dev.clear();
      }
      const r = await api<Res & { error?: string }>('/api/redeem', { body: { token, amount, idempotencyKey: idemKey.current } });
      if (r.status === 401) { setShop(null); setErr(r.data.error ?? 'Signed out'); return; }
      const j: Res = r.ok ? r.data : { status: 'DECLINED', amount, balanceAfter: null, reason: 'Network/server error - not charged', retryable: true };
      setRes(j); setPhase('result'); beep(j.status === 'APPROVED');
    } catch {
      const j: Res = { status: 'DECLINED', amount, balanceAfter: null, reason: 'Network error - tap Retry (safe, charged once)', retryable: true };
      setRes(j); setPhase('result'); beep(false);
    }
  }, [amount]);

  doRedeemRef.current = doRedeem;
  tRef.current = t;

  const getReaderVideo = useCallback((): HTMLVideoElement | null => readerRef.current?.querySelector('video') ?? null, []);
  const getReaderVideoTrack = useCallback((): MediaStreamTrack | null => {
    const stream = getReaderVideo()?.srcObject;
    if (!stream || !('getVideoTracks' in stream)) return null;
    return stream.getVideoTracks()[0] ?? null;
  }, [getReaderVideo]);

  useEffect(() => {
    if (phase !== 'pay' || !camOn) return;
    let stopped = false;
    let scanner: import('html5-qrcode').Html5Qrcode | null = null;
    let activeTrack: MediaStreamTrack | null = null;
    let stopPromise: Promise<void> | null = null;
    const timers: ReturnType<typeof setTimeout>[] = [];
    torchActiveRef.current = false;
    setTorchOn(false);
    setTorchSupported(false);
    setCamReady(false);

    const stopAndClear = (s: import('html5-qrcode').Html5Qrcode | null): Promise<void> => {
      if (!s) return Promise.resolve();
      if (stopPromise) return stopPromise;
      stopPromise = (async () => {
        try {
          const track = activeTrack ?? getReaderVideoTrack();
          if (torchActiveRef.current && track && track.readyState === 'live') {
            torchActiveRef.current = false;
            await track.applyConstraints({ advanced: [{ torch: false } as unknown as MediaTrackConstraintSet] }).catch(() => {});
          }
        } catch { /* ignore */ }
        try {
          if (s.isScanning) await s.stop();
        } catch { /* ignore */ }
        try {
          s.clear();
        } catch { /* ignore */ }
      })();
      return stopPromise;
    };

    const reader = readerRef.current;
    const fitVideo = (e: Event) => {
      const v = e.target as HTMLVideoElement;
      v.toggleAttribute('data-wide', v.videoWidth > v.videoHeight);
    };
    reader?.addEventListener('loadedmetadata', fitVideo, true);
    reader?.addEventListener('resize', fitVideo, true);

    const run = async () => {
      await camOpRef.current.catch(() => {});
      if (stopped) return;
      if (!navigator.mediaDevices?.getUserMedia) {
        setErr(tRef.current('Camera unavailable. Open over HTTPS and allow camera access.', 'الكاميرا غير متاحة. افتح الصفحة عبر HTTPS واسمح بالوصول.'));
        setCamOn(false);
        return;
      }
      const { Html5Qrcode } = await import('html5-qrcode');
      if (stopped || !readerRef.current) return;
      scanner = new Html5Qrcode('reader');
      scannerRef.current = scanner;
      const cfg = { fps: 12 };
      const onSuccess = async (text: string) => {
        if (stopped) return;
        // The camera can see our own payment QR (display or customer's phone). It is not a card: keep scanning.
        if (/\/p\/[A-Za-z0-9_-]{10,}\/?$/.test(text.trim())) return;
        stopped = true;
        scannerRef.current = null;
        const p = stopAndClear(scanner);
        camOpRef.current = p;
        await p;
        doRedeemRef.current(text);
      };
      try {
        try {
          await scanner.start({ facingMode: facing }, cfg, onSuccess, () => {});
        } catch (startErr) {
          const name = (startErr as { name?: string })?.name;
          if (stopped || name === 'NotAllowedError' || name === 'PermissionDeniedError' || facing === 'user') throw startErr;
          await scanner.start({ facingMode: 'user' }, cfg, onSuccess, () => {});
        }
        if (stopped) {
          await stopAndClear(scanner);
          return;
        }
        const video = getReaderVideo();
        if (video) {
          video.setAttribute('playsinline', 'true');
          video.setAttribute('webkit-playsinline', 'true');
          video.muted = true;
          if (video.paused) video.play().catch(() => {});
        }
        activeTrack = getReaderVideoTrack();
        setCamReady(true);

        const checkTorch = () => {
          if (stopped) return false;
          try {
            const track = activeTrack ?? getReaderVideoTrack();
            if (track) activeTrack = track;
            const caps = (track?.getCapabilities?.() ?? scanner?.getRunningTrackCapabilities?.()) as unknown as { torch?: boolean } | undefined;
            if (caps?.torch) {
              setTorchSupported(true);
              return true;
            }
          } catch { /* ignore */ }
          return false;
        };
        if (!checkTorch()) {
          timers.push(setTimeout(checkTorch, 350));
          timers.push(setTimeout(checkTorch, 900));
        }

        // Use enumerateDevices directly so we don't call getUserMedia again and kill the active rear camera.
        try {
          const devs = await navigator.mediaDevices.enumerateDevices();
          if (!stopped) setHasMultiCam(devs.filter((d) => d.kind === 'videoinput').length > 1);
        } catch { /* ignore */ }
      } catch {
        if (stopped) return;
        await stopAndClear(scanner);
        setErr(tRef.current('Camera unavailable. Allow camera access and retry.', 'الكاميرا غير متاحة. اسمح بالوصول وأعد المحاولة.'));
        setCamOn(false); // tap payment keeps working
      }
    };

    const current = run();
    camOpRef.current = current;

    return () => {
      stopped = true;
      timers.forEach(clearTimeout);
      reader?.removeEventListener('loadedmetadata', fitVideo, true);
      reader?.removeEventListener('resize', fitVideo, true);
      scannerRef.current = null;
      const s = scanner;
      camOpRef.current = current.finally(() => stopAndClear(s));
    };
  }, [phase, camOn, facing, getReaderVideo, getReaderVideoTrack]);

  /** The website's answer is the truth, also when the customer paid just before a cancel. */
  function settle(c: Charge, cancelled: boolean) {
    if (c.status === 'PENDING') return;
    setChargeId(''); session.current = null; void dev.clear();
    if (c.status === 'PAID') {
      invalidateCache('/api/cashier/'); // history and amount owed have changed
      setRes({ status: 'APPROVED', amount: c.amount, balanceAfter: null, guestName: c.guest, txId: c.txId }); setPhase('result'); beep(true);
    } else {
      setPhase('keypad');
      if (!cancelled) setErr(t('Time ran out. Nothing was charged.', 'انتهى الوقت. لم يتم خصم أي مبلغ.'));
    }
  }

  function startPay() {
    audio.current ??= new AudioContext(); audio.current.resume();
    idemKey.current = crypto.randomUUID(); setErr(''); setChargeId(''); setPhase('pay');
    const ses = { charge: Promise.resolve<string | null>(null), busy: false };
    session.current = ses;
    if (dev.status !== 'ready') { setTap('off'); return; }
    setTap('sending');
    const current = () => session.current === ses && !ses.busy;
    const created = api<{ id: string; url: string; error?: string }>('/api/terminal/charge', { body: { amount, till: tillId() } });
    ses.charge = created.then((r) => (r.ok ? (openLink.current = r.data.id) : null), () => null);
    void (async () => {
      try {
        const r = await created;
        if (r.status === 401) { setShop(null); return; }
        if (!r.ok) throw new Error();
        if (!current()) return;
        setChargeId(r.data.id);
        await dev.showPay({ url: r.data.url, amount }, { url: r.data.url, org: 'PAY', guest: shop ?? '', balance: amount, expiresAt: 'Tap or scan', plainDate: true });
        // Finished too late (already scanned or cancelled): take the link off the display again.
        if (current()) setTap('ready'); else if (!session.current || session.current === ses) void dev.clear();
      } catch {
        const id = await ses.charge;
        if (id) await api(`/api/terminal/charge/${id}`, { method: 'DELETE' }).catch(() => {});
        if (current()) { setChargeId(''); setTap('failed'); }
      }
    })();
  }

  async function cancelPay() {
    const ses = session.current;
    if (ses?.busy) return;
    if (ses) ses.busy = true;
    try {
      const id = await ses?.charge;
      if (id) {
        const r = await api<Charge>(`/api/terminal/charge/${id}`, { method: 'DELETE' });
        if (r.status === 401) return setShop(null);
        if (!r.ok) throw new Error();
        if (r.data.status === 'PAID') return settle(r.data, true);
      }
      session.current = null; setChargeId(''); setErr(''); setPhase('keypad'); void dev.clear();
    } catch {
      if (ses) ses.busy = false;
      toast(t('No connection. Check History before charging again.', 'لا يوجد اتصال. راجع السجل قبل التحصيل مرة أخرى.'), 'bad');
    }
  }

  function toggleCam() {
    setErr('');
    setCamOn((on) => { try { localStorage.setItem('kqcs.cam', on ? '0' : '1'); } catch { /* private mode */ } return !on; });
  }

  const settleRef = useRef(settle);
  settleRef.current = settle;
  useEffect(() => {
    if (!chargeId) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    // Each check is scheduled after the previous answer, so a slow network never stacks requests.
    const check = async () => {
      try {
        const r = await api<Charge>(`/api/terminal/charge/${chargeId}`, { noCache: true });
        if (!live) return;
        if (!session.current?.busy) { // otherwise a scan or cancel is in charge now
          if (r.ok) settleRef.current(r.data, false); else if (r.status === 401) setShop(null);
        }
      } catch { /* try again on the next tick */ }
      if (live) timer = setTimeout(check, 2000);
    };
    timer = setTimeout(check, 2000);
    return () => { live = false; clearTimeout(timer); };
  }, [chargeId]);

  async function toggleTorch() {
    const s = scannerRef.current;
    const track = getReaderVideoTrack();
    if (!s && !track) return;
    const next = !torchOn;
    try {
      if (track?.applyConstraints) {
        await track.applyConstraints({ advanced: [{ torch: next } as unknown as MediaTrackConstraintSet] });
      } else if (s?.applyVideoConstraints) {
        await s.applyVideoConstraints({ advanced: [{ torch: next } as unknown as MediaTrackConstraintSet] });
      } else {
        setTorchSupported(false);
        return;
      }
      torchActiveRef.current = next;
      setTorchOn(next);
    } catch (e) {
      const name = (e as { name?: string })?.name;
      if (name === 'NotSupportedError' || name === 'OverconstrainedError') setTorchSupported(false);
      toast(t('Flashlight unavailable on this camera', 'الفلاش غير متاح على هذه الكاميرا'), 'bad');
    }
  }

  const histQs = `from=${hf.from}&to=${hf.to}&status=${hf.status}&q=${encodeURIComponent(hf.q)}`;
  const histUrl = `/api/cashier/history?${histQs}&page=${hf.page}`;
  const histSeq = useRef(0);
  // Re-draws the history every second, so the Undo button goes away the moment its 10 minutes end.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (tab !== 'history') return; const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, [tab]);
  const loadHist = useCallback(async () => {
    const seq = ++histSeq.current;
    const r = await api<Hist>(histUrl);
    if (seq !== histSeq.current) return; // a newer filter or refresh has taken over
    if (r.ok) setHist(r.data); else if (r.status === 401) setShop(null);
  }, [histUrl]);
  const loadPays = useCallback(async () => {
    const r = await api<Pay>('/api/cashier/payments');
    if (r.ok) setPays(r.data); else if (r.status === 401) setShop(null);
  }, []);
  // Show what we already have at once, then refresh it. Skeletons only for something never loaded.
  useEffect(() => { if (tab !== 'history') return; setHist(getCached<Hist>(histUrl)); const h = setTimeout(loadHist, hf.q ? 300 : 0); return () => clearTimeout(h); }, [tab, histUrl, loadHist, hf.q]);
  useEffect(() => { if (tab !== 'payments') return; setPays(getCached<Pay>('/api/cashier/payments')); void loadPays(); }, [tab, loadPays]);
  useLive(() => { if (tab === 'history') void loadHist(); if (tab === 'payments') void loadPays(); }, { scope: 'cashier', enabled: !!shop && tab !== 'pay' });
  const setFilter = (p: Partial<typeof hf>) => setHf((x) => ({ ...x, page: 1, ...p }));

  async function doLogin(e: React.FormEvent) {
    e.preventDefault(); setErr(''); setLoginBusy(true);
    const r = await api<{ name: string; user: string | null; error?: string }>('/api/cashier/login', { body: { restaurantId: login.id, username: login.username, pin: login.pin, remember: login.remember } });
    setLoginBusy(false);
    if (!r.ok) return setErr(r.data.error ?? 'Error');
    clearApiCache(); setShop(r.data.name); setWho(r.data.user); setHist(null); setPays(null); setLogin({ ...login, pin: '' });
  }
  const key = (k: string) => setAmount((a) => {
    if (k === 'del') return a.slice(0, -1);
    if (k === '0' && a === '') return a;
    if (k === '.') return a.includes('.') ? a : (a || '0') + '.';
    if (a.includes('.') && a.split('.')[1].length >= 2) return a;
    return a.length >= 7 ? a : a + k;
  });
  const done = () => {
    // Never leave a tap link open behind the next customer.
    void session.current?.charge.then((id) => { if (id) { api(`/api/terminal/charge/${id}`, { method: 'DELETE' }).catch(() => {}); void dev.clear(); } });
    session.current = null; setRes(null); setAmount(''); setPhase('keypad'); };

  async function undo(txId: string, amountText: string, after: () => void) {
    if (!(await confirm({ title: t('Undo this charge?', 'التراجع عن هذه العملية؟'), message: t(`${amountText} SAR goes back to the guest.`, `يعود مبلغ ${amountText} ريال إلى الضيف.`), confirmText: t('Undo charge', 'تراجع'), danger: true }))) return;
    const r = await api('/api/cashier/undo', { body: { txId } });
    if (!r.ok) { toast(r.data.error, 'bad'); if (tab === 'history') void loadHist(); return; }
    toast(t('Charge undone', 'تم التراجع عن العملية')); after();
  }

  if (!checked) return <main className="grid min-h-screen place-items-center"><Skeleton className="h-10 w-40" /></main>;

  if (!shop) return (
    <main className="grid min-h-screen place-items-center bg-ink p-5">
      <div className="w-full max-w-sm space-y-5 rounded-3xl bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between"><div className="grid h-11 w-11 place-items-center rounded-xl border border-accent/60 bg-brand text-xl font-bold text-white">K</div><LangToggle /></div>
        <div><h1 className="text-2xl font-bold">{t('Cashier sign in', 'دخول الكاشير')}</h1><p className="text-sm text-ink/60">{t('Use the ID and password you were given.', 'استخدم الرقم وكلمة المرور اللذين زُوّدت بهما.')}</p></div>
        <form onSubmit={doLogin} className="space-y-3">
          <Field label={t('Partner ID', 'رقم الشريك')}><input className="input !py-3 text-lg" required autoCapitalize="off" autoComplete="off" value={login.id} onChange={(e) => setLogin({ ...login, id: e.target.value })} /></Field>
          <Field label={t('Username (leave empty for the main account)', 'اسم المستخدم (اتركه فارغاً للحساب الرئيسي)')}><input className="input !py-3 text-lg" dir="ltr" autoCapitalize="off" autoComplete="username" value={login.username} onChange={(e) => setLogin({ ...login, username: e.target.value })} /></Field>
          <Field label={t('Password', 'كلمة المرور')}><input className="input !py-3 text-lg" type="password" required minLength={4} maxLength={20} autoComplete="current-password" value={login.pin} onChange={(e) => setLogin({ ...login, pin: e.target.value })} /></Field>
          {err && <p role="alert" className="rounded-lg bg-bad/10 px-3 py-2 text-sm font-medium text-bad">{err}</p>}
          <BusyButton busy={loginBusy} className="btn btn-lg w-full">{t('Sign in', 'دخول')}</BusyButton>
        </form>
      </div>
    </main>
  );

  if (phase === 'result' && res) {
    const ok = res.status === 'APPROVED';
    return (
      <main role="alert" className={`flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center text-white ${ok ? 'bg-ok' : 'bg-bad'}`}>
        <div className="tick grid h-24 w-24 place-items-center rounded-full bg-white/20 text-6xl font-bold">{ok ? '✓' : '✕'}</div>
        <div className="text-4xl font-extrabold tracking-tight">{ok ? t('APPROVED', 'تمت الموافقة') : t('DECLINED', 'مرفوض')}</div>
        {res.guestName && <div className="text-xl font-medium opacity-90">{res.guestName}</div>}
        {res.cardNo && <div className="font-mono text-lg opacity-80" dir="ltr">{cardLabel(res.cardNo)}</div>}
        {ok ? (<>
          <div className="text-6xl font-extrabold tabular-nums" dir="ltr">−{res.amount} <span className="text-2xl">SAR</span></div>
          {res.replay && <div className="rounded-full bg-white/20 px-4 py-1 text-sm font-semibold">{t('Duplicate scan: charged once', 'مسح مكرر: تم الخصم مرة واحدة')}</div>}
        </>) : <div className="max-w-sm text-2xl font-bold">{res.reason}</div>}
        <div className="mt-6 flex flex-col gap-3">
          {!ok && res.retryable && lastToken.current && (
            <button disabled={retrying} onClick={async () => { setRetrying(true); await doRedeem(lastToken.current); setRetrying(false); }} className="flex items-center justify-center gap-2 rounded-2xl bg-white px-12 py-4 text-xl font-bold text-ink disabled:opacity-60">
              <RefreshCw size={18} className={retrying ? 'animate-spin' : ''} />{t('Retry charge', 'إعادة المحاولة')}
            </button>
          )}
          <button onClick={done} className={!ok && res.retryable ? 'rounded-2xl border-2 border-white/60 px-12 py-3 text-base font-semibold' : 'rounded-2xl bg-white px-12 py-4 text-xl font-bold text-ink'}>{t('Next customer', 'العميل التالي')}</button>
          {ok && res.txId && <button onClick={() => undo(res.txId!, res.amount, done)} className="flex items-center justify-center gap-2 rounded-2xl border-2 border-white/60 px-12 py-3 text-base font-semibold"><Undo2 size={18} />{t('Wrong amount? Undo', 'مبلغ خاطئ؟ تراجع')}</button>}
        </div>
      </main>
    );
  }

  const statusTone = (s: Row['status']) => (s === 'Paid' ? 'ok' : s === 'Undone' ? 'warn' : 'bad') as 'ok' | 'warn' | 'bad';
  const statusText = (s: Row['status']) => ({ Paid: t('Paid', 'مدفوعة'), Undone: t('Undone', 'تم التراجع'), Declined: t('Declined', 'مرفوضة') })[s];
  const wide = tab !== 'pay';

  return (
    <main className={`mx-auto flex min-h-[100dvh] flex-col gap-3 p-4 ${wide ? 'max-w-2xl' : 'max-w-md'}`}>
      <header className="flex items-center justify-between rounded-2xl bg-ink p-3 text-white">
        <div className="flex items-center gap-2 font-bold"><span className="grid h-8 w-8 place-items-center rounded-lg border border-accent/60 bg-brand text-sm">{shop.slice(0, 1)}</span><span>{shop}{who && <span className="block text-xs font-normal text-white/60">{who}</span>}</span></div>
        <div className="flex items-center gap-2"><LangToggle /><button aria-label="Sign out" className="rounded-lg p-2 hover:bg-white/10" onClick={async () => { await fetch('/api/cashier/me', { method: 'DELETE' }); clearApiCache(); setHist(null); setPays(null); setShop(null); }}><LogOut size={18} /></button></div>
      </header>
      <nav className="grid grid-cols-3 gap-1 rounded-2xl bg-ink/5 p-1">
        {(['pay', 'history', 'payments'] as const).map((k) => <button key={k} onClick={() => { if (phase === 'pay') return; setTab(k); }} className={`rounded-xl py-2.5 text-sm font-semibold ${tab === k ? 'bg-white shadow-sm' : 'text-ink/60'}`}>{k === 'pay' ? t('Charge', 'تحصيل') : k === 'history' ? t('History', 'السجل') : t('Payments', 'المدفوعات')}</button>)}
      </nav>

      {tab === 'pay' && phase === 'keypad' && (<>
        <div className="rounded-2xl bg-white p-5 text-end shadow-card" dir="ltr" aria-live="polite"><div className="text-xs font-semibold uppercase tracking-wide text-ink/50">{t('Amount', 'المبلغ')}</div><div className="text-6xl font-extrabold tabular-nums">{amount || '0'}<span className="ms-2 text-xl font-semibold text-ink/50">SAR</span></div></div>
        {err && <p role="alert" className="rounded-lg bg-bad/10 px-3 py-2 text-sm font-medium text-bad">{err}</p>}
        <div className="grid grid-cols-3 gap-2" dir="ltr">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'].map((k) => <button key={k} onClick={() => key(k)} aria-label={k === 'del' ? 'Delete' : k} className="rounded-2xl bg-white py-5 text-3xl font-bold shadow-card transition active:scale-95 active:bg-ink/10">{k === 'del' ? <Delete className="mx-auto" /> : k}</button>)}
        </div>
        <button className="btn btn-lg mt-1 w-full" disabled={!(Number(amount) > 0)} onClick={startPay}><ScanLine />{t('Pay', 'دفع')}</button>
        {dev.status === 'disconnected' && (
          <div className="flex gap-2">
            {dev.canBle && <button className="btn-ghost flex-1" onClick={() => dev.connectBle()}>{t('Display: Bluetooth', 'الشاشة: بلوتوث')}</button>}
            {dev.canUsb && <button className="btn-ghost flex-1" onClick={() => dev.connect()}>{t('Display: USB', 'الشاشة: USB')}</button>}
          </div>
        )}
        {dev.status === 'connecting' && <p className="text-center text-sm text-ink/60">{t('Connecting to the display…', 'جارٍ الاتصال بالشاشة…')}</p>}
        {dev.error && <p className="text-center text-xs text-bad">{dev.error}</p>}
      </>)}

      {tab === 'pay' && phase === 'pay' && (<>
        <div className="text-center text-3xl font-extrabold tabular-nums" dir="ltr">{amount} SAR</div>
        <label className="flex items-center justify-between rounded-2xl bg-white px-4 py-2.5 font-semibold shadow-card">
          {t('Camera', 'الكاميرا')}
          <button type="button" role="switch" aria-checked={camOn} onClick={toggleCam} dir="ltr" className={`flex h-7 w-12 items-center rounded-full p-1 transition ${camOn ? 'justify-end bg-ok' : 'justify-start bg-ink/20'}`}><span className="h-5 w-5 rounded-full bg-white shadow" /></button>
        </label>
        {tap !== 'off' && <p role="status" className={`text-center text-sm font-medium ${tap === 'failed' ? 'text-bad' : 'text-ink/70'}`}>{tap === 'sending' ? t('Sending to the display…', 'جارٍ الإرسال إلى الشاشة…') : tap === 'ready' ? t('Display ready: customer can tap or scan it.', 'الشاشة جاهزة: يمكن للعميل اللمس أو المسح.') : t('Tap payment did not start. Check the display and connection.', 'لم يبدأ الدفع باللمس. تحقق من الشاشة والاتصال.')}</p>}
        {tap === 'off' && !camOn && <p className="text-center text-sm font-medium text-bad">{t('Turn the camera on, or cancel and connect the display.', 'شغّل الكاميرا، أو ألغِ ووصّل الشاشة.')}</p>}
        {err && <p role="alert" className="rounded-lg bg-bad/10 px-3 py-2 text-sm font-medium text-bad">{err}</p>}
        <div className={`${camOn ? '' : 'hidden'} relative mx-auto aspect-square w-[min(100%,22rem,calc(100dvh_-_22rem))] min-w-[12rem] shrink-0 overflow-hidden rounded-2xl bg-black`}>
          <div id="reader" ref={readerRef} className="h-full w-full overflow-hidden" />
          {camReady && <div className="pointer-events-none absolute inset-[12%] rounded-2xl border-4 border-white/90" />}
          {!camReady && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-white/80">
              <div className="flex flex-col items-center gap-2">
                <RefreshCw size={22} className="animate-spin" />
                <span>{t('Starting camera…', 'جارٍ تشغيل الكاميرا…')}</span>
              </div>
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {camOn && torchSupported && <button type="button" className="btn-ghost flex-1 !px-3" onClick={toggleTorch}>{torchOn ? <FlashlightOff size={16} /> : <Flashlight size={16} />}{torchOn ? t('Flash off', 'إطفاء الفلاش') : t('Flash on', 'تشغيل الفلاش')}</button>}
          {camOn && hasMultiCam && <button type="button" className="btn-ghost flex-1 !px-3" onClick={() => setFacing((f) => (f === 'environment' ? 'user' : 'environment'))}><SwitchCamera size={16} />{t('Switch camera', 'تبديل الكاميرا')}</button>}
          <button type="button" className="btn-ghost flex-1 !px-3" onClick={cancelPay}>{t('Cancel', 'إلغاء')}</button>
        </div>
      </>)}

      {tab === 'history' && (<>
        <DateRange from={hf.from} to={hf.to} onChange={(from, to) => setFilter({ from, to })} />
        <div className="flex flex-wrap gap-2">
          {([['ALL', t('All', 'الكل')], ['APPROVED', t('Paid', 'مدفوعة')], ['UNDONE', t('Undone', 'تم التراجع')], ['DECLINED', t('Declined', 'مرفوضة')]] as const).map(([v, l]) => <button key={v} className={`btn-sm ${hf.status === v ? 'btn' : 'btn-ghost'}`} onClick={() => setFilter({ status: v })}>{l}</button>)}
          <div className="relative min-w-[10rem] flex-1"><Search size={14} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink/40" /><input className="input !py-1.5 !ps-8" placeholder={t('Guest, ID or card no.', 'الضيف أو الهوية أو رقم القسيمة')} value={hf.q} onChange={(e) => setFilter({ q: e.target.value })} /></div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div className="card !p-3"><div className="text-[11px] font-semibold uppercase tracking-wide text-ink/50">{t('Purchases', 'المشتريات')}</div>{hist ? <div className="text-xl font-bold tabular-nums">{hist.totals.purchases}</div> : <Skeleton className="mt-1 h-7 w-12" />}</div>
          <div className="card !p-3"><div className="text-[11px] font-semibold uppercase tracking-wide text-ink/50">{t('Total (SAR)', 'الإجمالي (ريال)')}</div>{hist ? <div className="text-xl font-bold tabular-nums text-ok">{money(hist.totals.amount)}</div> : <Skeleton className="mt-1 h-7 w-20" />}</div>
          <div className="card !p-3"><div className="text-[11px] font-semibold uppercase tracking-wide text-ink/50">{t('Undone / declined', 'تراجع / مرفوض')}</div>{hist ? <div className="text-xl font-bold tabular-nums">{hist.totals.undone} / {hist.totals.declined}</div> : <Skeleton className="mt-1 h-7 w-16" />}</div>
        </div>
        <ul className="divide-y divide-ink/10 rounded-2xl bg-white shadow-card">
          {hist === null ? [0, 1, 2, 3, 4].map((i) => <li key={i} className="space-y-2 p-4"><Skeleton className="h-4 w-40" /><Skeleton className="h-3 w-24" /></li>)
            : hist.rows.length === 0 ? <li className="p-8 text-center text-sm text-ink/50">{t('Nothing found for these filters.', 'لا توجد نتائج لهذه الفلاتر.')}</li>
            : hist.rows.map((x) => (
              <li key={x.id} className="flex items-center justify-between gap-2 p-3">
                <div className="min-w-0"><div className="truncate font-semibold">{x.guest} <span className="font-normal text-ink/50">· {x.room} · <bdi>{cardLabel(x.cardNo)}</bdi></span></div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink/50"><span>{new Date(x.at).toLocaleString(loc, { dateStyle: 'medium', timeStyle: 'short' })}</span><Badge tone={statusTone(x.status)}>{statusText(x.status)}</Badge>{x.reason && <span>{x.reason}</span>}{x.by && <span>{x.by}</span>}</div></div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className={`font-bold tabular-nums ${x.status === 'Paid' ? 'text-ok' : 'text-ink/40 line-through'}`}>{money(x.amount)}</span>
                  {x.canUndo && now - new Date(x.at).getTime() <= 10 * 60_000 && <button className="btn-danger btn-sm" onClick={() => undo(x.id, x.amount, loadHist)}><Undo2 size={12} />{t('Undo', 'تراجع')}</button>}
                </div>
              </li>))}
        </ul>
        <div className="flex items-center justify-between text-sm">
          <a className="btn-ghost btn-sm" href={`/api/cashier/history?${histQs}&format=csv`}><Download size={14} />CSV</a>
          <div className="flex items-center gap-2"><span className="text-ink/60">{hist ? `${hist.count} ${t('records', 'سجل')}` : ''}</span>
            <button className="btn-ghost btn-sm" disabled={!hist || hf.page <= 1} onClick={() => setHf({ ...hf, page: hf.page - 1 })} aria-label="Previous"><ChevronLeft size={14} className="rtl:rotate-180" /></button>
            <span className="tabular-nums">{hist ? `${hist.page}/${hist.pages}` : '–'}</span>
            <button className="btn-ghost btn-sm" disabled={!hist || hf.page >= hist.pages} onClick={() => setHf({ ...hf, page: hf.page + 1 })} aria-label="Next"><ChevronRight size={14} className="rtl:rotate-180" /></button></div>
        </div>
        <p className="text-center text-xs text-ink/40">{t('You can undo your own charges for 10 minutes, while the coupon is active.', 'يمكنك التراجع عن عملياتك فقط خلال 10 دقائق، ما دامت القسيمة نشطة.')}</p>
      </>)}

      {tab === 'payments' && (<>
        <div className="grid grid-cols-2 gap-2">
          <div className="card !p-4"><div className="text-xs font-semibold uppercase tracking-wide text-ink/50">{t('Owed to you', 'المستحق لك')}</div>{pays ? <div className="text-2xl font-bold tabular-nums text-warn">{money(pays.owed)}</div> : <Skeleton className="mt-1 h-8 w-24" />}</div>
          <div className="card !p-4"><div className="text-xs font-semibold uppercase tracking-wide text-ink/50">{t('Total received', 'إجمالي المستلم')}</div>{pays ? <div className="text-2xl font-bold tabular-nums text-ok">{money(pays.paidTotal)}</div> : <Skeleton className="mt-1 h-8 w-24" />}</div>
        </div>
        <h2 className="mt-1 font-bold">{t('Payments received', 'الدفعات المستلمة')}</h2>
        <ul className="divide-y divide-ink/10 rounded-2xl bg-white shadow-card">
          {pays === null ? [0, 1, 2].map((i) => <li key={i} className="space-y-2 p-4"><Skeleton className="h-4 w-32" /><Skeleton className="h-3 w-48" /></li>)
            : pays.rows.length === 0 ? <li className="p-8 text-center text-sm text-ink/50">{t('No payments yet. They appear here after a payment is made to you.', 'لا توجد دفعات بعد. تظهر هنا بعد أن يتم الدفع لك.')}</li>
            : pays.rows.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 p-3">
                <div><div className="font-mono text-sm font-bold" dir="ltr">{payNo(p.number)}</div><div className="text-xs text-ink/50">{new Date(p.at).toLocaleString(loc, { dateStyle: 'medium', timeStyle: 'short' })}{p.note ? ` · ${p.note}` : ''}</div></div>
                <span className="font-bold tabular-nums text-ok">{money(p.amount)}</span>
              </li>))}
        </ul>
      </>)}
    </main>
  );
}
