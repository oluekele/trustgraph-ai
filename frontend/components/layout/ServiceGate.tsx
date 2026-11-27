'use client';

import { CheckCircle2, Loader2, ServerCrash, ShieldHalf } from 'lucide-react';
import { Fragment, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { checkServices, type ServicesHealth, setUnavailableHandler } from '@/lib/api';

const POLL_INTERVAL_MS = 3_000;
const GIVE_UP_AFTER_MS = 3 * 60_000;
/** Below the 15-minute idle timeout after which free-tier hosts put services to sleep. */
const KEEP_ALIVE_MS = 10 * 60_000;
/** Avoid flashing a loading screen when the services answer straight away. */
const SHOW_CHECKING_AFTER_MS = 600;

type Phase = 'checking' | 'waking' | 'ready' | 'failed';

const STEPS: { key: keyof ServicesHealth; label: string }[] = [
  { key: 'gateway', label: 'API gateway' },
  { key: 'database', label: 'Database' },
  { key: 'governance', label: 'Governance engine' },
];

const allUp = (health: ServicesHealth) => health.gateway && health.database && health.governance;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Holds the UI back until the gateway, database and governance engine all
 * report healthy, waking them if they were asleep. If a request later fails
 * because a service went away, it waits for recovery and then remounts the
 * app so every page refetches its data.
 */
export function ServiceGate({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('checking');
  const [health, setHealth] = useState<ServicesHealth>({ gateway: false, database: false, governance: false });
  const [showChecking, setShowChecking] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [generation, setGeneration] = useState(0);
  const run = useRef(0);
  const phaseRef = useRef<Phase>('checking');
  phaseRef.current = phase;

  const wake = useCallback(async (remountWhenReady: boolean) => {
    const id = ++run.current;
    const started = Date.now();
    setElapsed(0);
    while (run.current === id) {
      const current = await checkServices();
      if (run.current !== id) return;
      setHealth(current);
      if (allUp(current)) {
        setPhase('ready');
        if (remountWhenReady) setGeneration((value) => value + 1);
        return;
      }
      if (Date.now() - started > GIVE_UP_AFTER_MS) {
        setPhase('failed');
        return;
      }
      setPhase('waking');
      await sleep(POLL_INTERVAL_MS);
      setElapsed(Math.round((Date.now() - started) / 1000));
    }
  }, []);

  // Initial check before anything else renders.
  useEffect(() => {
    void wake(false);
    const timer = setTimeout(() => setShowChecking(true), SHOW_CHECKING_AFTER_MS);
    return () => {
      run.current += 1;
      clearTimeout(timer);
    };
  }, [wake]);

  // A request failed with "unavailable": confirm, then wait for recovery.
  useEffect(() => {
    let confirming = false;
    setUnavailableHandler(() => {
      if (phaseRef.current !== 'ready' || confirming) return;
      confirming = true;
      void checkServices().then((current) => {
        confirming = false;
        if (phaseRef.current !== 'ready' || allUp(current)) return;
        setHealth(current);
        setPhase('waking');
        void wake(true);
      });
    });
    return () => setUnavailableHandler(null);
  }, [wake]);

  // Keep the services awake while someone has the dashboard open and visible.
  useEffect(() => {
    if (phase !== 'ready') return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void checkServices();
    }, KEEP_ALIVE_MS);
    return () => clearInterval(timer);
  }, [phase]);

  if (phase === 'ready') return <Fragment key={generation}>{children}</Fragment>;
  if (phase === 'checking' && !showChecking) return null;

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div
        role="status"
        aria-live="polite"
        className="w-full max-w-sm rounded-lg border border-line bg-surface p-6 shadow-[var(--shadow)]"
      >
        <div className="flex items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-md bg-accent text-accent-fg">
            <ShieldHalf className="size-4.5" aria-hidden />
          </span>
          <p className="text-[13px] font-bold tracking-wide">TrustGraph AI</p>
        </div>

        {phase === 'failed' ? (
          <>
            <ServerCrash className="mt-5 size-7 text-deny" aria-hidden />
            <h1 className="mt-2 text-base font-semibold">Services did not start</h1>
            <p className="mt-1 text-[13px] text-muted">
              At least one service is still not responding after three minutes. Check the hosting dashboard, then try
              again.
            </p>
          </>
        ) : (
          <>
            <h1 className="mt-5 text-base font-semibold">
              {phase === 'checking' ? 'Connecting…' : 'Starting TrustGraph services'}
            </h1>
            {phase === 'waking' ? (
              <p className="mt-1 text-[13px] text-muted">
                The hosted services sleep after a period without traffic and are starting up now. This usually takes
                under a minute.
              </p>
            ) : null}
          </>
        )}

        <ul className="mt-4 flex flex-col gap-2">
          {STEPS.map(({ key, label }) => (
            <li key={key} className="flex items-center gap-2 text-[13px]">
              {health[key] ? (
                <CheckCircle2 className="size-4 text-allow" aria-hidden />
              ) : phase === 'failed' ? (
                <ServerCrash className="size-4 text-deny" aria-hidden />
              ) : (
                <Loader2 className="size-4 animate-spin text-muted" aria-hidden />
              )}
              <span className={health[key] ? 'text-fg' : 'text-fg-2'}>{label}</span>
              <span className="sr-only">{health[key] ? 'ready' : 'not ready'}</span>
            </li>
          ))}
        </ul>

        {phase === 'waking' && elapsed > 0 ? <p className="mt-4 text-[11px] text-muted">Waiting {elapsed}s</p> : null}
        {phase === 'failed' ? (
          <Button className="mt-5" variant="primary" onClick={() => void wake(true)}>
            Try again
          </Button>
        ) : null}
      </div>
    </div>
  );
}
