'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { buildFrame, toBase64, type FrameData } from './cardframe';

/** USB-serial chips found on ESP32 boards: Silicon Labs CP210x, WCH CH340/CH9102, FTDI, Espressif native USB. */
const FILTERS = [{ usbVendorId: 0x10c4 }, { usbVendorId: 0x1a86 }, { usbVendorId: 0x0403 }, { usbVendorId: 0x303a }];
const BAUD = 921600;
const IDLE_CLEAR_MS = 5 * 60_000; // never leave a guest's name and balance on the screen

export type DeviceInfo = { device: string; fw: string; w: number; h: number; nfc: boolean };
export type DeviceStatus = 'unsupported' | 'disconnected' | 'connecting' | 'ready';
type Reply = Record<string, any>;

type Ctx = {
  status: DeviceStatus; info: DeviceInfo | null; error: string | null; autoShow: boolean; setAutoShow: (v: boolean) => void;
  connect: (all?: boolean) => Promise<void>; disconnect: () => Promise<void>;
  show: (card: FrameData) => Promise<Reply>; clear: () => Promise<void>;
};
const DeviceCtx = createContext<Ctx>({ status: 'unsupported', info: null, error: null, autoShow: false, setAutoShow: () => {}, connect: async () => {}, disconnect: async () => {}, show: async () => ({}), clear: async () => {} });
export const useDevice = () => useContext(DeviceCtx);

export function DeviceProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<DeviceStatus>('disconnected');
  const [info, setInfo] = useState<DeviceInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [autoShow, setAutoShowState] = useState(true);
  const portRef = useRef<SerialPort | null>(null);
  const writerRef = useRef<WritableStreamDefaultWriter<Uint8Array> | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const pending = useRef(new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>());
  const seq = useRef(0);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);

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

  const closePort = useCallback(async () => {
    const port = portRef.current; portRef.current = null;
    if (idleTimer.current) clearTimeout(idleTimer.current);
    failAll('Display disconnected');
    try { await readerRef.current?.cancel(); } catch { /* already closed */ }
    try { writerRef.current?.releaseLock(); } catch { /* ignore */ }
    readerRef.current = null; writerRef.current = null;
    try { await port?.close(); } catch { /* ignore */ }
    setInfo(null); setStatus('disconnected');
  }, []);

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
    if (portRef.current === port) await closePort(); // cable pulled
  }, [closePort]);

  /** Open a port and make sure it really is a KQCs display (it must answer "hello" with its identity). */
  const attach = useCallback(async (port: SerialPort): Promise<boolean> => {
    if (portRef.current || busy.current) return false;
    busy.current = true; setStatus('connecting'); setError(null);
    try {
      await port.open({ baudRate: BAUD });
      try { await port.setSignals({ dataTerminalReady: false, requestToSend: false }); } catch { /* not supported by every adapter */ }
      portRef.current = port; writerRef.current = port.writable!.getWriter();
      void readLoop(port);
      for (let attempt = 0; attempt < 8; attempt++) { // the board restarts when the port opens, so ask a few times
        try {
          const r = await send({ cmd: 'hello' }, 700);
          if (r.device === 'KQCS-DISPLAY') { setInfo({ device: r.device, fw: String(r.fw ?? ''), w: Number(r.w ?? 320), h: Number(r.h ?? 240), nfc: !!r.nfc }); setStatus('ready'); return true; }
          break;
        } catch { /* not ready yet */ }
      }
      await closePort(); setError('That device did not identify itself as a KQCs display.'); return false;
    } catch (e) {
      await closePort();
      setError(e instanceof Error && /busy|in use|already/i.test(e.message) ? 'The port is in use by another tab or program (close the Arduino Serial Monitor).' : 'Could not open the port.');
      return false;
    } finally { busy.current = false; }
  }, [readLoop, send, closePort]);

  // Automatic detection: ports the user already approved once are opened on page load and whenever the cable is plugged in.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serial' in navigator)) { setStatus('unsupported'); return; }
    let cancelled = false;
    (async () => { for (const p of await navigator.serial.getPorts()) { if (cancelled) return; if (await attach(p)) break; } if (!portRef.current) setStatus('disconnected'); })();
    const onConnect = (e: Event) => { void attach(e.target as SerialPort); };
    const onDisconnect = (e: Event) => { if (e.target === portRef.current) void closePort(); };
    navigator.serial.addEventListener('connect', onConnect); navigator.serial.addEventListener('disconnect', onDisconnect);
    return () => { cancelled = true; navigator.serial.removeEventListener('connect', onConnect); navigator.serial.removeEventListener('disconnect', onDisconnect); };
  }, [attach, closePort]);

  const connect = useCallback(async (all = false) => {
    if (!('serial' in navigator)) return;
    try { const port = await navigator.serial.requestPort(all ? {} : { filters: FILTERS }); await attach(port); }
    catch (e) { if (!(e instanceof DOMException && e.name === 'NotFoundError')) setError('Could not select the port.'); else setStatus(portRef.current ? 'ready' : 'disconnected'); }
  }, [attach]);

  const armIdleClear = useCallback(() => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => { void send({ cmd: 'clear' }, 3000).catch(() => {}); }, IDLE_CLEAR_MS);
  }, [send]);

  const show = useCallback(async (card: FrameData) => {
    const { bmp } = buildFrame(card);
    const r = await send({ cmd: 'show', bmp: toBase64(bmp), url: card.url }, 10000);
    armIdleClear(); return r;
  }, [send, armIdleClear]);

  const clear = useCallback(async () => {
    if (!writerRef.current) return;
    if (idleTimer.current) clearTimeout(idleTimer.current);
    await send({ cmd: 'clear' }, 4000).catch(() => {});
  }, [send]);

  return <DeviceCtx.Provider value={{ status, info, error, autoShow, setAutoShow, connect, disconnect: closePort, show, clear }}>{children}</DeviceCtx.Provider>;
}
