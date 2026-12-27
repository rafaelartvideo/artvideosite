import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import App from "./app/App.tsx";
import { AppRuntimeBoundary, installModuleLoadRecovery } from "./app/AppRuntimeBoundary.tsx";
import { AppQueryProvider } from "./app/providers/AppQueryProvider.tsx";
import { installCrmAutofillPolicy } from "./shared/ui/admin/crm-autofill-policy.ts";
import "./styles/index.css";

installModuleLoadRecovery();
installCrmAutofillPolicy();

// Separate origin and service worker: never register this worker on the CRM.
if (window.location.hostname === "motorista.unionworld.com.br" && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/motorista-sw.js", {scope: "/", updateViaCache: "none"}).catch(() => undefined);
}

createRoot(document.getElementById("root")!).render(
  <AppRuntimeBoundary>
    <BrowserRouter>
      <AppQueryProvider>
        <App />
      </AppQueryProvider>
    </BrowserRouter>
  </AppRuntimeBoundary>,
);
