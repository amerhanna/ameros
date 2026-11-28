// code.js - Executed from VFS inside AppPreviewer iframe
(function () {
  console.log("[VFS code.js] Script initialized successfully!");

  function logMessage(msg) {
    const logEl = document.getElementById("log");
    if (logEl) {
      const time = new Date().toLocaleTimeString();
      const line = document.createElement("div");
      line.textContent = `[${time}] ${msg}`;
      logEl.appendChild(line);
      logEl.scrollTop = logEl.scrollHeight;
    }
  }

  function init() {
    const badge = document.getElementById("status-badge");
    if (badge) {
      badge.textContent = "✓ code.js loaded & active from VFS!";
      badge.classList.add("active");
    }

    logMessage("code.js loaded and executed via AppPreviewer.");

    let count = 0;
    const btn = document.getElementById("counter-btn");
    if (btn) {
      btn.addEventListener("click", () => {
        count++;
        btn.textContent = `Click Me: ${count} clicks`;
        logMessage(`Button clicked! New count: ${count}`);
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
