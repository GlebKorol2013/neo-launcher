import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { ErrorBoundary, reportUiError } from "./components/ErrorBoundary";

window.addEventListener("error", (e) => reportUiError("window.error", e.error || e.message));
window.addEventListener("unhandledrejection", (e) => reportUiError("unhandledrejection", e.reason));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary where="app" full>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
