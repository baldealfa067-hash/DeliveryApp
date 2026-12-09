import { useSyncExternalStore } from "react";
import { isIOS } from "@/lib/push";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

/**
 * O botão "Instalar a app" da landing (§50: poucos passos).
 *
 * O Chrome/Android só deixa instalar a partir do evento `beforeinstallprompt`,
 * que chega quando o browser decide que a PWA é instalável — pode não chegar
 * nunca (iOS não o tem; outros browsers também não). Por isso devolve
 * `podeInstalar` e o ecrã mostra instruções em vez de um botão morto.
 * Guardamos o evento antes de carregar as páginas lazy e partilhamo-lo.
 */
let evento: BeforeInstallPromptEvent | null = null;
const subscribers = new Set<() => void>();

function setEvento(next: BeforeInstallPromptEvent | null) {
  evento = next;
  subscribers.forEach((notify) => notify());
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    setEvento(event as BeforeInstallPromptEvent);
  });
  window.addEventListener("appinstalled", () => setEvento(null));
}

function subscribe(notify: () => void) {
  subscribers.add(notify);
  return () => { subscribers.delete(notify); };
}

async function instalar() {
  const prompt = evento;
  if (!prompt) return;
  setEvento(null);
  try {
    await prompt.prompt();
    return (await prompt.userChoice).outcome;
  } catch {
    return undefined;
  }
}

export const useInstallApp = () => {
  const podeInstalar = useSyncExternalStore(subscribe, () => evento !== null, () => false);
  return { podeInstalar, instalar, ios: isIOS() };
};
