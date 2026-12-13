import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
// Type: Instrument Sans (UI + display) and Geist Mono (readouts), self-hosted
// with font-display: swap. Only the weights the scale uses are loaded; the
// system stops at semibold.
import "@fontsource/instrument-sans/400.css";
import "@fontsource/instrument-sans/500.css";
import "@fontsource/instrument-sans/600.css";
import "@fontsource/geist-mono/500.css";
import "@fontsource/geist-mono/600.css";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
