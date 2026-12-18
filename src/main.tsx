import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { AuthProvider } from "./components/AuthProvider";
import "./index.css";
import "./i18n";
import { installGlobalChunkErrorHandler } from "./lib/chunkError";

// Bound automatic retries even if the entry bundle loads but a lazy route fails.
installGlobalChunkErrorHandler();

// PWA: regista o service worker após o carregamento inicial da página.
// Estrutura pronta para notificações push; sem cache de assets.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((err) => {
      console.warn("Falha ao registar o service worker:", err);
    });
  });
}

// AuthProvider: uma só leitura de sessão + papéis partilhada por toda a app
// (sem ele, cada componente refazia a query a user_roles no arranque).
createRoot(document.getElementById("root")!).render(
  <AuthProvider>
    <App />
  </AuthProvider>,
);