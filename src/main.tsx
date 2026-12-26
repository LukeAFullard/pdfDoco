import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import "./index.css";
import App from "./App";
import { notifySwUpdateReady } from "./pwaUpdate";

// Offline support. Registered here rather than injected into every HTML page so the
// landing page never installs the worker or downloads the app's precache.
const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    notifySwUpdateReady(() => {
      void updateSW(true);
    });
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
