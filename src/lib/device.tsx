'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { buildFrame, toBase64, DEFAULT_H, DEFAULT_W, type FrameData, packRows } from './cardframe';

/** USB-serial chips found on ESP32 boards: Silicon Labs CP210x, WCH CH340/CH9102, FTDI, Espressif native USB. */
const FILTERS = [{ usbVendorId: 0x10c4 }, { usbVendorId: 0x1a86 }, { usbVendorId: 0x0403 }, { usbVendorId: 0x303a }];
const BAUD = 921600;
// Bluetooth: Nordic UART service, matching the display's firmware.
const NUS = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
const IDLE_CLEAR_MS = 5 * 60_000; // never leave a guest's name and balance on the screen

export type DeviceInfo = { device: string; fw: string; w: number; h: number; nfc: boolean; panel?: string };
export type DeviceStatus = 'unsupported' | 'disconnected' | 'connecting' | 'ready';
export type DisplayConfig = { panel: 'st7789' | 'ili9341'; invert: -1 | 0 | 1; rgb: boolean; rot: 0 | 1 | 2 | 3; mirror: boolean };
type Reply = Record<string, any>;
/** One open connection to the display, over either cable or Bluetooth. */
type Link = { kind: 'usb' | 'ble'; write: (d: Uint8Array) => Promise<void>; close: () => Promise<void> };

type Ctx = {
  status: DeviceStatus; info: DeviceInfo | null; error: string | null; autoShow: boolean; setAutoShow: (v: boolean) => void;
  canUsb: boolean; canBle: boolean; connectBle: () => Promise<void>;
  connect: (all?: boolean) => Promise<void>; disconnect: () => Promise<void>;
  show: (card: FrameData, opts?: { writeNfc?: boolean }) => Promise<Reply>; clear: () => Promise<void>;
  showPay: (p: { url: string; amount: string }, fallback: FrameData) => Promise<Reply>;
  test: () => Promise<void>; getConfig: () => Promise<DisplayConfig>; configure: (c: DisplayConfig) => Promise<void>;
};
const none = async () => { throw new Error('Display is not connected'); };
const DeviceCtx = createContext<Ctx>({ status: 'unsupported', info: null, error: null, canUsb: false, canBle: false, connectBle: async () => {}, autoShow: false, setAutoShow: () => {}, connect: async () => {}, disconnect: async () => {}, show: none as never, showPay: none as never, clear: async () => {}, test: none, getConfig: none as never, configure: none });
export const useDevice = () => useContext(DeviceCtx);

export function DeviceProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<DeviceStatus>('disconnected');
  const [info, setInfo] = useState<DeviceInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [autoShow, setAutoShowState] = useState(true);
  const infoRef = useRef<DeviceInfo | null>(null);
  const [canUsb, setCanUsb] = useState(false);
  const [canBle, setCanBle] = useState(false);
  const linkRef = useRef<Link | null>(null);
  const bleDevice = useRef<any>(null);
  const pending = useRef(new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>());
  const seq = useRef(0);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const displayGen = useRef(0);
  const showingRef = useRef(false);

  const setAutoShow = (v: boolean) => { setAutoShowState(v); localStorage.setItem('kqcs.autoShow', v ? '1' : '0'); };
  const failAll = (msg: string) => { pending.current.forEach((p) => { clearTimeout(p.timer); p.reject(new Error(msg)); }); pending.current.clear(); };

  const send = useCallback(async (cmd: Reply, timeout = 2000): Promise<Reply> => {
    const link = linkRef.current; if (!link) throw new Error('Display is not connected');
    const id = ++seq.current;
    const line = new TextEncoder().encode(JSON.stringify({ ...cmd, seq: id }) + '\n');
    return new Promise<Reply>((resolve, reject) => {
      // Bluetooth is much slower than the cable, so give it longer.
      const timer = setTimeout(() => { pending.current.delete(id); reject(new Error('The display did not answer')); }, link.kind === 'ble' ? timeout + 15000 : timeout);
      pending.current.set(id, { resolve, reject, timer });
      link.write(line).catch((e) => { clearTimeout(timer); pending.current.delete(id); reject(e instanceof Error ? e : new Error(String(e))); });
    });
  }, []);

  /** Serialize show/clear/test commands so rapid open/close never leaves a stale QR or NFC tag active. */
  const enqueue = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const next = queueRef.current.then(fn, fn);
    queueRef.current = next.catch(() => {});
    return next;
  }, []);

  const closePort = useCallback(async (clearFirst = false) => {
    if (clearFirst && linkRef.current) {
      displayGen.current++;
      showingRef.current = false;
      if (idleTimer.current) clearTimeout(idleTimer.current);
      await send({ cmd: 'clear' }, 1500).catch(() => {});
    }
    const link = linkRef.current; linkRef.current = null;
    if (idleTimer.current) clearTimeout(idleTimer.current);
    showingRef.current = false;
    failAll('Display disconnected');
    await link?.close().catch(() => {});
    infoRef.current = null; setInfo(null); setStatus('disconnected');
  }, [send]);

  /** Collect bytes into lines and hand each reply to whoever asked. */
  const receiver = useCallback(() => {
    const dec = new TextDecoder(); let buf = '';
    return (bytes: any) => {
      buf += dec.decode(bytes, { stream: true });
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith('{')) continue; // boot messages and noise
        try {
          const msg = JSON.parse(line) as Reply;
          const p = typeof msg.seq === 'number' ? pending.current.get(msg.seq) : undefined;
          if (p) { clearTimeout(p.timer); pending.current.delete(msg.seq); msg.ok === false ? p.reject(new Error(msg.error ?? 'The display refused the command')) : p.resolve(msg); }
        } catch { /* partial or garbled line */ }
      }
    };
  }, []);

  /** Ask "who are you?" until a KQCs display answers (the board restarts when the port opens, so it can take a moment). */
  const handshake = useCallback(async (attempts = 8): Promise<boolean> => {
    for (let a = 0; a < attempts; a++) {
      try {
        const r = await send({ cmd: 'hello' }, linkRef.current?.kind === 'ble' ? 30000 : 700);
        if (r.device !== 'KQCS-DISPLAY') return false;
        const next: DeviceInfo = { device: r.device, fw: String(r.fw ?? ''), w: Number(r.w ?? DEFAULT_W), h: Number(r.h ?? DEFAULT_H), nfc: !!r.nfc, panel: r.panel };
        infoRef.current = next; setInfo(next); setStatus('ready');
        return true;
      } catch {
        if (!linkRef.current) return false;
        if (linkRef.current.kind === 'ble') await new Promise((res) => setTimeout(res, 1500)); // the pairing dialog may still be open
      }
    }
    return false;
  }, [send]);

  const attach = useCallback(async (port: SerialPort): Promise<boolean> => {
    if (linkRef.current || busy.current) return false;
    busy.current = true; setStatus('connecting'); setError(null);
    try {
      await port.open({ baudRate: BAUD });
      try { await port.setSignals({ dataTerminalReady: false, requestToSend: false }); } catch { /* not supported by every adapter */ }
      const writer = port.writable!.getWriter();
      const reader = port.readable!.getReader();
      const link: Link = {
        kind: 'usb',
        write: (d) => writer.write(d),
        close: async () => {
          try { await reader.cancel(); } catch { /* already closed */ }
          try { reader.releaseLock(); writer.releaseLock(); } catch { /* ignore */ }
          await port.close();
        }
      };
      linkRef.current = link;
      const onBytes = receiver();
      void (async () => {
        try { for (;;) { const { value, done } = await reader.read(); if (done) break; onBytes(value); } } catch { /* unplugged */ }
        if (linkRef.current === link) await closePort(false); // cable pulled
      })();
      if (await handshake()) return true;
      await closePort(false); setError('That device did not identify itself as a KQCs display.'); return false;
    } catch (e) {
      await closePort(false);
      setError(e instanceof Error && /busy|in use|already/i.test(e.message) ? 'The port is in use by another tab or program (close the Arduino Serial Monitor).' : 'Could not open the port.');
      return false;
    } finally { busy.current = false; }
  }, [receiver, handshake, closePort]);

  /** Bluetooth: works in Chrome or Edge on Android phones and computers. */
  const reconnectRef = useRef<() => void>(() => {});
  const connectBle = useCallback(async (quiet = false) => {
    const bluetooth = (navigator as any).bluetooth;
    if (!bluetooth || linkRef.current || busy.current) return;
    busy.current = true; setError(null);
    try {
      // Reuse the last chosen display so a dropped connection is one tap to restore.
      const dev = bleDevice.current ?? await bluetooth.requestDevice({ filters: [{ services: [NUS] }] });
      setStatus('connecting');
      const gatt = await dev.gatt.connect();
      const service = await gatt.getPrimaryService(NUS);
      const rx = await service.getCharacteristic(NUS_RX);
      const tx = await service.getCharacteristic(NUS_TX);
      const onBytes = receiver();
      const onValue = (e: any) => onBytes(e.target.value as DataView);
      await tx.startNotifications();
      tx.addEventListener('characteristicvaluechanged', onValue);
      let chain: Promise<void> = Promise.resolve(); // Bluetooth allows one write at a time
      const onLost = () => { if (linkRef.current === link) void closePort(false).then(() => reconnectRef.current()); };
      const link: Link = {
        kind: 'ble',
        write: (d) => {
          const next = chain.then(async () => { for (let i = 0; i < d.length; i += 240) await rx.writeValueWithResponse(d.slice(i, i + 240)); });
          chain = next.catch(() => {});
          return next;
        },
        close: async () => {
          tx.removeEventListener('characteristicvaluechanged', onValue);
          dev.removeEventListener('gattserverdisconnected', onLost);
          dev.gatt.disconnect();
        }
      };
      dev.addEventListener('gattserverdisconnected', onLost);
      linkRef.current = link; bleDevice.current = dev;
      if (!(await handshake(3))) { await closePort(false); if (!quiet) { bleDevice.current = null; setError('Pairing failed. Type the code shown on the display, then try again.'); } }
    } catch (e) {
      await closePort(false);
      if (!quiet && !(e instanceof DOMException && e.name === 'NotFoundError')) { bleDevice.current = null; setError('Could not connect by Bluetooth. Move closer and try again.'); }
      setStatus('disconnected');
    } finally { busy.current = false; }
  }, [receiver, handshake, closePort]);

  // Display switched off or out of range: try again a few times before asking for a tap.
  reconnectRef.current = () => void (async () => {
    for (const wait of [1000, 4000, 10000, 20000]) {
      await new Promise((r) => setTimeout(r, wait));
      if (!bleDevice.current || linkRef.current) return; // disconnected on purpose, or already back
      await connectBle(true);
    }
  })();

  // Keep the screen awake while a display is connected: a sleeping phone drops the connection.
  useEffect(() => {
    if (status !== 'ready') return;
    let lock: any = null, over = false;
    const take = () => {
      if (document.visibilityState !== 'visible') return;
      (navigator as any).wakeLock?.request('screen').then((l: any) => { if (over) void l.release(); else lock = l; }).catch(() => {});
    };
    take();
    document.addEventListener('visibilitychange', take);
    return () => { over = true; document.removeEventListener('visibilitychange', take); void lock?.release().catch(() => {}); };
  }, [status]);

  // Automatic detection: ports the user already approved once are opened on page load and whenever the cable is plugged in.
  useEffect(() => {
    const usb = 'serial' in navigator, ble = 'bluetooth' in navigator;
    setCanUsb(usb); setCanBle(ble);
    if (!usb && !ble) { setStatus('unsupported'); return; }
    let cancelled = false;
    if (usb) (async () => { for (const p of await navigator.serial.getPorts()) { if (cancelled) return; if (await attach(p)) break; } if (!linkRef.current) setStatus('disconnected'); })();
    // Where the browser remembers Bluetooth permissions, rejoin the display after a reload.
    if (ble) void (navigator as any).bluetooth.getDevices?.().then((list: any[]) => {
      const known = list.find((d) => d.name?.startsWith('KQCs-'));
      if (known && !linkRef.current && !bleDevice.current && !cancelled) { bleDevice.current = known; void connectBle(true); }
    }).catch(() => {});
    const onConnect = (e: Event) => { void attach(e.target as SerialPort); };
    const onPageHide = () => {
      if (linkRef.current && showingRef.current) {
        showingRef.current = false;
        void send({ cmd: 'clear' }, 500).catch(() => {});
      }
    };
    if (usb) navigator.serial.addEventListener('connect', onConnect);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      cancelled = true;
      if (usb) navigator.serial.removeEventListener('connect', onConnect);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [attach, closePort, send]);

  const connect = useCallback(async (all = false) => {
    if (!('serial' in navigator)) return;
    try { const port = await navigator.serial.requestPort(all ? {} : { filters: FILTERS }); await attach(port); }
    catch (e) { if (!(e instanceof DOMException && e.name === 'NotFoundError')) setError('Could not select the port.'); else setStatus(linkRef.current ? 'ready' : 'disconnected'); }
  }, [attach]);

  const clear = useCallback(async () => {
    displayGen.current++;
    if (!linkRef.current) return;
    if (idleTimer.current) clearTimeout(idleTimer.current);
    showingRef.current = false;
    await enqueue(() => send({ cmd: 'clear' }, 4000).catch(() => {}));
  }, [send, enqueue]);

  const armIdleClear = useCallback(() => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => { void clear(); }, IDLE_CLEAR_MS);
  }, [clear]);

  const show = useCallback(async (card: FrameData, opts?: { writeNfc?: boolean }) => {
    const myGen = ++displayGen.current;
    const writeNfc = opts?.writeNfc !== false;
    const width = infoRef.current?.w ?? DEFAULT_W;
    const { bmp } = buildFrame(card, width, infoRef.current?.h ?? DEFAULT_H); // the picture matches the screen the board reports
    const packs = String(infoRef.current?.fw ?? '').localeCompare('1.4.0', undefined, { numeric: true }) >= 0;
    const payload = { cmd: 'show', z: packs ? 1 : 0, bmp: toBase64(packs ? packRows(bmp, width / 8) : bmp), url: writeNfc ? card.url : '' };
    return enqueue(async () => {
      // If a newer show or clear arrived while waiting in the queue, skip this obsolete frame.
      if (myGen !== displayGen.current) return { ok: true, skipped: true };
      const r = await send(payload, 10000);
      if (myGen === displayGen.current) {
        showingRef.current = true;
        armIdleClear();
      }
      return r;
    });
  }, [send, enqueue, armIdleClear]);

  /** Payment QR: the board draws it from the link. Boards with older firmware get the picture instead. */
  const showPay = useCallback(async (p: { url: string; amount: string }, fallback: FrameData) => {
    const myGen = ++displayGen.current;
    try {
      return await enqueue(async () => {
        if (myGen !== displayGen.current) return { ok: true, skipped: true } as Reply;
        const r = await send({ cmd: 'pay', url: p.url, amount: p.amount }, 8000);
        if (myGen === displayGen.current) { showingRef.current = true; armIdleClear(); }
        return r;
      });
    } catch (e) {
      if (e instanceof Error && e.message === 'unknown command') return show(fallback);
      throw e;
    }
  }, [send, enqueue, armIdleClear, show]);

  const test = useCallback(async () => {
    displayGen.current++;
    if (idleTimer.current) clearTimeout(idleTimer.current);
    showingRef.current = true;
    await enqueue(() => send({ cmd: 'test' }, 4000));
  }, [send, enqueue]);

  const disconnect = useCallback(async () => { await closePort(true); bleDevice.current = null; }, [closePort]);

  const getConfig = useCallback(async (): Promise<DisplayConfig> => {
    const r = await send({ cmd: 'getconfig' }, 3000);
    return { panel: r.panel === 'ili9341' ? 'ili9341' : 'st7789', invert: [-1, 0, 1].includes(r.invert) ? r.invert : -1, rgb: !!r.rgb, rot: ([0, 1, 2, 3].includes(r.rot) ? r.rot : 0) as 0 | 1 | 2 | 3, mirror: !!r.mirror };
  }, [send]);

  /** Save new display settings: the board restarts, then we find it again. */
  const configure = useCallback(async (c: DisplayConfig) => {
    await send({ cmd: 'config', panel: c.panel, invert: c.invert, rgb: c.rgb ? 1 : 0, rot: c.rot, mirror: c.mirror ? 1 : 0 }, 3000);
    setStatus('connecting');
    await new Promise((r) => setTimeout(r, 1500));
    if (!(await handshake(12))) { await closePort(false); throw new Error('The display did not come back. Unplug it and plug it in again.'); }
  }, [send, handshake, closePort]);

  return <DeviceCtx.Provider value={{ status, info, error, autoShow, setAutoShow, canUsb, canBle, connectBle: () => connectBle(), connect, disconnect, show, showPay, clear, test, getConfig, configure }}>{children}</DeviceCtx.Provider>;
}
