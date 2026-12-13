'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CheckCircle2, Loader2, QrCode, XCircle } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  parseEmbeddedSignupMessage,
  type EmbeddedSignupSession,
} from '@/lib/whatsapp/embedded-signup-client';

// Minimal surface of the Facebook JS SDK this card touches.
type FbLoginResponse = { authResponse?: { code?: string } | null; status?: string };
type FbSdk = {
  init: (opts: Record<string, unknown>) => void;
  login: (cb: (response: FbLoginResponse) => void, opts: Record<string, unknown>) => void;
};
declare global {
  interface Window {
    FB?: FbSdk;
    fbAsyncInit?: () => void;
  }
}

type PublicConfig = {
  enabled: boolean;
  app_id: string | null;
  config_id: string | null;
  graph_version: string;
};

type ConnectResult = {
  success: boolean;
  coexistence?: boolean;
  registration_error?: string | null;
  two_step_pin?: string | null;
  sync?: { contacts: boolean; history: boolean; error: string | null } | null;
  phone_info?: { display_phone_number?: string; verified_name?: string };
  error?: string;
};

const SDK_LOCALES: Record<string, string> = {
  en: 'en_US',
  es: 'es_LA',
  pt: 'pt_BR',
  ko: 'ko_KR',
};

const SDK_SCRIPT_ID = 'facebook-jssdk';

/**
 * "Connect with QR" — Meta's Embedded Signup popup.
 *
 * The business owner logs in to Facebook inside Meta's own window,
 * picks the WhatsApp account and number and, for a number that lives
 * on the WhatsApp Business app, scans a QR code from the phone. No ids
 * or tokens are typed: the popup hands back a short-lived code that
 * the server exchanges (see /api/whatsapp/embedded-signup).
 *
 * Renders nothing when the deployment has not configured Embedded
 * Signup (META_APP_ID + META_EMBEDDED_SIGNUP_CONFIG_ID) — the manual
 * form below stays the only path, exactly as before.
 */
export function EmbeddedSignupCard({
  canEdit,
  onConnected,
}: {
  canEdit: boolean;
  onConnected: () => void | Promise<void>;
}) {
  const t = useTranslations('Settings.whatsapp');
  const locale = useLocale();

  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [sdkReady, setSdkReady] = useState(false);
  // The SDK script never arrived: an ad blocker or a network policy is
  // holding back connect.facebook.net. Say so instead of spinning.
  const [sdkBlocked, setSdkBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ConnectResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  // The popup reports through two channels that can land in either
  // order: a postMessage with the ids, and the FB.login callback with
  // the code. Hold both until the pair is complete.
  const sessionRef = useRef<Extract<EmbeddedSignupSession, { kind: 'finished' }> | null>(null);
  const codeRef = useRef<string | null>(null);
  const submittedRef = useRef(false);

  useEffect(() => {
    if (!canEdit) return;
    let cancelled = false;
    fetch('/api/whatsapp/embedded-signup')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: PublicConfig | null) => {
        if (!cancelled && data) setConfig(data);
      })
      .catch(() => {
        // Not fatal: the card just stays hidden.
      });
    return () => {
      cancelled = true;
    };
  }, [canEdit]);

  // Load the SDK ahead of the click. FB.login must run synchronously
  // inside the click handler or the browser blocks the popup, so the
  // button stays disabled until the SDK is ready.
  useEffect(() => {
    if (!config?.enabled || !config.app_id) return;
    const init = () => {
      window.FB?.init({
        appId: config.app_id,
        autoLogAppEvents: true,
        xfbml: false,
        version: config.graph_version,
      });
      setSdkReady(true);
    };
    if (window.FB) {
      init();
      return;
    }
    window.fbAsyncInit = init;
    if (!document.getElementById(SDK_SCRIPT_ID)) {
      const script = document.createElement('script');
      script.id = SDK_SCRIPT_ID;
      script.async = true;
      script.defer = true;
      script.crossOrigin = 'anonymous';
      script.src = `https://connect.facebook.net/${SDK_LOCALES[locale] ?? 'en_US'}/sdk.js`;
      script.onerror = () => {
        // Drop the tag so a later visit to this page can try again.
        script.remove();
        setSdkBlocked(true);
      };
      document.body.appendChild(script);
    }
  }, [config, locale]);

  const submit = useCallback(async () => {
    const session = sessionRef.current;
    const code = codeRef.current;
    if (!session || !code || submittedRef.current) return;
    submittedRef.current = true;
    try {
      const res = await fetch('/api/whatsapp/embedded-signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          phone_number_id: session.phoneNumberId,
          waba_id: session.wabaId,
          coexistence: session.coexistence,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as ConnectResult;
      if (!res.ok) {
        setFailure(data.error || t('qrFailed'));
        toast.error(data.error || t('qrFailed'));
        return;
      }
      setResult(data);
      if (data.success) {
        toast.success(t('qrConnected'));
      } else {
        toast.warning(data.registration_error || t('qrSavedNotRegistered'));
      }
      await onConnected();
    } catch {
      setFailure(t('qrFailed'));
      toast.error(t('qrFailed'));
    } finally {
      setBusy(false);
    }
  }, [onConnected, t]);

  useEffect(() => {
    if (!config?.enabled) return;
    const onMessage = (event: MessageEvent) => {
      const session = parseEmbeddedSignupMessage(event.origin, event.data);
      if (!session) return;
      if (session.kind === 'finished') {
        sessionRef.current = session;
        void submit();
        return;
      }
      if (session.kind === 'cancelled') {
        setBusy(false);
        setFailure(t('qrCancelled'));
        return;
      }
      if (session.kind === 'finished_without_number') {
        setBusy(false);
        setFailure(t('qrNoNumber'));
        return;
      }
      setBusy(false);
      setFailure(session.message || t('qrFailed'));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [config?.enabled, submit, t]);

  if (!canEdit || !config?.enabled) return null;

  const launch = () => {
    if (!window.FB || !config.config_id) return;
    sessionRef.current = null;
    codeRef.current = null;
    submittedRef.current = false;
    setResult(null);
    setFailure(null);
    setBusy(true);
    // Plain (non-async) callback: the SDK rejects async functions.
    window.FB.login(
      (response) => {
        const code = response.authResponse?.code;
        if (!code) {
          // Closed without finishing. The postMessage handler may have
          // already set a more specific reason.
          setBusy(false);
          setFailure((current) => current ?? t('qrCancelled'));
          return;
        }
        codeRef.current = code;
        void submit();
      },
      {
        config_id: config.config_id,
        response_type: 'code',
        override_default_response_type: true,
        extras: {
          setup: {},
          // Offers "connect your existing WhatsApp Business app" — the
          // QR-scan flow — next to registering a new number.
          featureType: 'whatsapp_business_app_onboarding',
          sessionInfoVersion: '3',
        },
      },
    );
  };

  const connectedLabel =
    result?.phone_info?.verified_name || result?.phone_info?.display_phone_number || '';

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-foreground flex items-center gap-2">
          <QrCode className="size-4 text-primary" />
          {t('qrTitle')}
        </CardTitle>
        <CardDescription className="text-muted-foreground">{t('qrDesc')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          <li>{t('qrStep1')}</li>
          <li>{t('qrStep2')}</li>
          <li>{t('qrStep3')}</li>
        </ol>

        <Button onClick={launch} disabled={busy || !sdkReady}>
          {busy || (!sdkReady && !sdkBlocked) ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <QrCode className="size-4" />
          )}
          {busy ? t('qrConnecting') : t('qrButton')}
        </Button>

        {sdkBlocked && !sdkReady && (
          <p className="text-sm text-status-warning">{t('qrSdkBlocked')}</p>
        )}

        {failure && !busy && (
          <Alert className="bg-red-950/30 border-red-700/50">
            <div className="flex items-start gap-3">
              <XCircle className="size-5 text-red-400 mt-0.5 shrink-0" />
              <AlertDescription className="text-red-100/80 text-sm">{failure}</AlertDescription>
            </div>
          </Alert>
        )}

        {result && (
          <Alert className="bg-card border-border">
            <div className="flex items-start gap-3">
              {result.success ? (
                <CheckCircle2 className="size-5 text-primary mt-0.5 shrink-0" />
              ) : (
                <XCircle className="size-5 text-amber-400 mt-0.5 shrink-0" />
              )}
              <div className="flex-1 min-w-0 space-y-1">
                <AlertTitle className="text-foreground mb-0">
                  {!result.success
                    ? t('qrSavedNotRegistered')
                    : connectedLabel
                      ? t('qrConnectedTo', { name: connectedLabel })
                      : t('qrConnected')}
                </AlertTitle>
                {result.success && (
                  <AlertDescription className="text-muted-foreground text-sm">
                    {result.coexistence ? t('qrCoexistenceNote') : t('qrCloudNote')}
                  </AlertDescription>
                )}
                {result.sync && (result.sync.contacts || result.sync.history) && (
                  <p className="text-xs text-muted-foreground">{t('qrSyncRequested')}</p>
                )}
                {result.two_step_pin && (
                  <p className="text-sm text-amber-300">
                    {t('qrPinNotice', { pin: result.two_step_pin })}
                  </p>
                )}
                {result.registration_error && (
                  <p className="text-sm text-amber-300">{result.registration_error}</p>
                )}
              </div>
            </div>
          </Alert>
        )}

        <p className="text-xs text-muted-foreground">{t('qrFootnote')}</p>
      </CardContent>
    </Card>
  );
}
