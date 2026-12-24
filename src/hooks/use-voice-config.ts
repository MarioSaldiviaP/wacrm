"use client";

import { useCallback, useEffect, useState } from "react";

/** What `/api/voice/config` answers. Never the key or the secret. */
export interface VoiceSettings {
  configured: boolean;
  /** Calls go to the local stand-in: nobody's phone rings. */
  sample?: boolean;
  id?: string;
  has_key?: boolean;
  has_webhook_secret?: boolean;
  agent_id?: string | null;
  phone_number_id?: string | null;
  completed_tag_id?: string | null;
  outbound_enabled?: boolean;
  transcribe_enabled?: boolean;
  note_voice_id?: string | null;
  /** The team can talk to the system. */
  has_control_agent?: boolean;
}

/** null until loaded, and if it could not be read: voice stays hidden. */
export function useVoiceConfig() {
  const [config, setConfig] = useState<VoiceSettings | null>(null);
  const reload = useCallback(async () => {
    const res = await fetch("/api/voice/config").catch(() => null);
    if (res?.ok) setConfig(await res.json());
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);
  return { config, reload };
}
