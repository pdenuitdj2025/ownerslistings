// Light (off-white, the default) or dark (blue) theme for every page before the tool. Same saved choice as the tool ("vk-theme").
// Loaded in <head> without defer, so the page never flashes the wrong colours.
(function () {
  var r = document.documentElement, KEY = "vk-theme", t = "light";
  try { if (localStorage.getItem(KEY) === "dark") t = "dark"; } catch (e) {}
  r.setAttribute("data-theme", t);
  var st = document.createElement("style");
  st.textContent =
    ".vk-theme{display:inline-flex;gap:2px;padding:3px;border-radius:999px;background:rgba(127,150,180,.16);color:inherit;flex:none;margin-left:10px}" +
    ".vk-theme button{all:unset;cursor:pointer;display:grid;place-items:center;width:30px;height:24px;border-radius:999px;opacity:.7}.vk-theme button:focus-visible{outline:2px solid #3FA0DC;outline-offset:1px}" +
    ".vk-theme button[aria-pressed=true]{background:#0A5A9A;color:#fff;opacity:1}" +
    ".vk-theme.fixed{position:fixed;right:122px;bottom:14px;z-index:99;background:#fff;box-shadow:0 4px 18px rgba(12,44,82,.22);color:#0C2C52;margin:0}" +
    "[data-theme=dark]{color-scheme:dark}[data-theme=dark] .vk-lang.fixed,[data-theme=dark] .vk-theme.fixed{background:#16304D;color:#E6EDF6}" +
    "[data-theme=dark] img[src^='/logo.png']{content:url(/logo-white.png)}" +
    ".top>.mut{margin-left:auto;margin-right:8px}";
  document.head.appendChild(st);
  var svg = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
  function mount() {
    var w = document.createElement("div"); w.className = "vk-theme"; w.setAttribute("role", "group"); w.setAttribute("aria-label", "Θέμα");
    w.innerHTML = '<button type="button" data-th="light" title="Ανοιχτό θέμα" aria-label="Ανοιχτό θέμα">' + svg + '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg></button>' +
      '<button type="button" data-th="dark" title="Σκούρο θέμα" aria-label="Σκούρο θέμα">' + svg + '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg></button>';
    var b = w.querySelectorAll("button");
    function paint() { var c = r.getAttribute("data-theme"); for (var i = 0; i < 2; i++) b[i].setAttribute("aria-pressed", b[i].getAttribute("data-th") === c); }
    for (var i = 0; i < 2; i++) b[i].addEventListener("click", function () { var v = this.getAttribute("data-th"); r.setAttribute("data-theme", v); try { localStorage.setItem(KEY, v); } catch (e) {} paint(); });
    var host = document.querySelector(".nav .container") || document.querySelector("body>.top");
    if (host) host.insertBefore(w, host.querySelector(".vk-lang")); else { w.className += " fixed"; document.body.appendChild(w); }
    paint();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
})();
