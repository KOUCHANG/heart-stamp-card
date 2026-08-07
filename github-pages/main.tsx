import React from "react";
import { createRoot } from "react-dom/client";
import StampCardApp from "../app/StampCardApp";
import "../app/globals.css";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <StampCardApp />
  </React.StrictMode>,
);
