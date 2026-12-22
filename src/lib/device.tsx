'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { buildFrame, toBase64, DEFAULT_H, DEFAULT_W, type FrameData } from './cardframe';

/** USB-serial chips found on ESP32 boards: Silicon Labs CP210x, WCH CH340/CH9102, FTDI, Espressif native USB. */
const FILTERS = [{ usbVendorId: 0x10c4 }, { usbVendorId: 0x1a86 }, { usbVendorId: 0x0403 }, { usbVendorId: 0x303a }];
const BAUD = 921600;
const IDLE_CLEAR_MS = 5 * 60_000; // never leave a guest's name and balance on the screen

export type DeviceInfo = { device: string; fw: string; w: number; h: number; nfc: boolean; panel?: string };
export type DeviceStatus = 'unsupported' | 'disconnected' | 'connecting' | 'ready';
export type DisplayConfig = { panel: 'st7789' | 'ili9341'; invert: -1 | 0 | 1; rgb: boolean; rot: 0 | 1 | 2 | 3; mirror: boolean };
type Reply = Record<string, any>;

type Ctx = {
  status: DeviceStatus; info: DeviceInfo | null; error: string | null; autoShow: boolean; setAutoShow: (v: boolean) => void;
  connect: (all?: boolean) => Promise<void>; disconnect: () => Promise<void>;
  show: (card: FrameData, opts?: { writeNfc?: boolean }) => Promise<Reply>; clear: () => Promise<void>;
  test: () => Promise<void>; getConfig: () => Promise<DisplayConfig>; configure: (c: DisplayConfig) => Promise<void>;
};
const none = async () => { throw new Error('Display is not connected'); };
const DeviceCtx = createContext<Ctx>({ status: 'unsupported', info: null, error: null, autoShow: false, setAutoShow: () => {}, connect: async () => {}, disconnect: async () => {}, show: none as never, clear: async () => {}, test: none, getConfig: none as never, configure: none });
export const useDevice = () => useContext(DeviceCtx);

export function DeviceProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<DeviceStatus>('disconnected');
  const [info, setInfo] = useState<DeviceInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [autoShow, setAutoShowState] = useState(true);
  const infoRef = useRef<DeviceInfo | null>(null);
  const portRef = useRef<SerialPort | null>(null);
  const writerRef = useRef<WritableStreamDefaultWriter<Uint8Array> | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const pending = useRef(new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>());
  const seq = useRef(0);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const displayGen = useRef(0);
  const showingRef = useRef(false);

  useEffect(() => { const v = localStorage.getItem('kqcs.autoShow'); if (v !== null) setAutoShowState(v === '1'); }, []);
  const setAutoShow = (v: boolean) => { setAutoShowState(v); localStorage.setItem('kqcs.autoShow', v ? '1' : '0'); };
  const failAll = (msg: string) => { pending.current.forEach((p) => { clearTimeout(p.timer); p.reject(new Error(msg)); }); pending.current.clear(); };

  const send = useCallback(async (cmd: Reply, timeout = 2000): Promise<Reply> => {
    const w = writerRef.current; if (!w) throw new Error('Display is not connected');
    const id = ++seq.current;
    const line = new TextEncoder().encode(JSON.stringify({ ...cmd, seq: id }) + '\n');
    return new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(() => { pending.current.delete(id); reject(new Error('The display did not answer')); }, timeout);
      pending.current.set(id, { resolve, reject, timer });
      w.write(line).catch((e) => { clearTimeout(timer); pending.current.delete(id); reject(e instanceof Error ? e : new Error(String(e))); });
    });
  }, []);

  /** Serialize show/clear/test commands so rapid open/close never leaves a stale QR or NFC tag active. */
  const enqueue = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const next = queueRef.current.then(fn, fn);
    queueRef.current = next.catch(() => {});
    return next;
  }, []);

  const closePort = useCallback(async (clearFirst = false) => {
    if (clearFirst && writerRef.current) {
      displayGen.current++;
      showingRef.current = false;
      if (idleTimer.current) clearTimeout(idleTimer.current);
      await send({ cmd: 'clear' }, 1500).catch(() => {});
    }
    const port = portRef.current; portRef.current = null;
    if (idleTimer.current) clearTimeout(idleTimer.current);
    showingRef.current = false;
    failAll('Display disconnected');
    try { await readerRef.current?.cancel(); } catch { /* already closed */ }
    try { writerRef.current?.releaseLock(); } catch { /* ignore */ }
    readerRef.current = null; writerRef.current = null;
    try { await port?.close(); } catch { /* ignore */ }
    infoRef.current = null; setInfo(null); setStatus('disconnected');
  }, [send]);

  const readLoop = useCallback(async (port: SerialPort) => {
    const dec = new TextDecoder(); let buf = '';
    while (port.readable && portRef.current === port) {
      const reader = port.readable.getReader(); readerRef.current = reader;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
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
        }
      } catch { /* unplugged */ } finally { try { reader.releaseLock(); } catch { /* ignore */ } }
      if (portRef.current !== port) return;
      break;
    }
    if (portRef.current === port) await closePort(false); // cable pulled
  }, [closePort]);

  /** Ask "who are you?" until a KQCs display answers (the board restarts when the port opens, so it can take a moment). */
  const handshake = useCallback(async (attempts = 8): Promise<boolean> => {
    for (let a = 0; a < attempts; a++) {
      try {
        const r = await send({ cmd: 'hello' }, 700);
        if (r.device !== 'KQCS-DISPLAY') return false;
        const next: DeviceInfo = { device: r.device, fw: String(r.fw ?? ''), w: Number(r.w ?? DEFAULT_W), h: Number(r.h ?? DEFAULT_H), nfc: !!r.nfc, panel: r.panel };
        infoRef.current = next; setInfo(next); setStatus('ready');
        return true;
      } catch { /* not ready yet */ }
    }
    return false;
  }, [send]);

  const attach = useCallback(async (port: SerialPort): Promise<boolean> => {
    if (portRef.current || busy.current) return false;
    busy.current = true; setStatus('connecting'); setError(null);
    try {
      await port.open({ baudRate: BAUD });
      try { await port.setSignals({ dataTerminalReady: false, requestToSend: false }); } catch { /* not supported by every adapter */ }
      portRef.current = port; writerRef.current = port.writable!.getWriter();
      void readLoop(port);
      if (await handshake()) return true;
      await closePort(false); setError('That device did not identify itself as a KQCs display.'); return false;
    } catch (e) {
      await closePort(false);
      setError(e instanceof Error && /busy|in use|already/i.test(e.message) ? 'The port is in use by another tab or program (close the Arduino Serial Monitor).' : 'Could not open the port.');
      return false;
    } finally { busy.current = false; }
  }, [readLoop, handshake, closePort]);

  // Automatic detection: ports the user already approved once are opened on page load and whenever the cable is plugged in.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serial' in navigator)) { setStatus('unsupported'); return; }
    let cancelled = false;
    (async () => { for (const p of await navigator.serial.getPorts()) { if (cancelled) return; if (await attach(p)) break; } if (!portRef.current) setStatus('disconnected'); })();
    const onConnect = (e: Event) => { void attach(e.target as SerialPort); };
    const onDisconnect = (e: Event) => { if (e.target === portRef.current) void closePort(false); };
    const onPageHide = () => {
      if (writerRef.current && showingRef.current) {
        showingRef.current = false;
        void send({ cmd: 'clear' }, 500).catch(() => {});
      }
    };
    navigator.serial.addEventListener('connect', onConnect);
    navigator.serial.addEventListener('disconnect', onDisconnect);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      cancelled = true;
      navigator.serial.removeEventListener('connect', onConnect);
      navigator.serial.removeEventListener('disconnect', onDisconnect);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [attach, closePort, send]);

  const connect = useCallback(async (all = false) => {
    if (!('serial' in navigator)) return;
    try { const port = await navigator.serial.requestPort(all ? {} : { filters: FILTERS }); await attach(port); }
    catch (e) { if (!(e instanceof DOMException && e.name === 'NotFoundError')) setError('Could not select the port.'); else setStatus(portRef.current ? 'ready' : 'disconnected'); }
  }, [attach]);

  const clear = useCallback(async () => {
    displayGen.current++;
    if (!writerRef.current) return;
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
    const { bmp } = buildFrame(card, infoRef.current?.w ?? DEFAULT_W, infoRef.current?.h ?? DEFAULT_H); // the picture matches the screen the board reports
    const payload = { cmd: 'show', bmp: toBase64(bmp), url: writeNfc ? card.url : '' };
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

  const test = useCallback(async () => {
    displayGen.current++;
    if (idleTimer.current) clearTimeout(idleTimer.current);
    showingRef.current = true;
    await enqueue(() => send({ cmd: 'test' }, 4000));
  }, [send, enqueue]);

  const disconnect = useCallback(() => closePort(true), [closePort]);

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

  return <DeviceCtx.Provider value={{ status, info, error, autoShow, setAutoShow, connect, disconnect, show, clear, test, getConfig, configure }}>{children}</DeviceCtx.Provider>;
}
