import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import { Settings } from "../types";

export function useSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);

  useEffect(() => {
    invoke<Settings>("get_settings").then(setSettings);
  }, []);

  const save = useCallback(async (next: Settings) => {
    await invoke("save_settings", { settings: next });
    setSettings(next);
  }, []);

  return { settings, save };
}
