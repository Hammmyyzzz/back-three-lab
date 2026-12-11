// Runs before first paint (a file, not inline, so the Content-Security-Policy stays 'self'): the reader's
// saved theme, else dark, the site's default. The toggle in the masthead writes the same key.
try {
  var t = localStorage.getItem("btl-theme");
  document.documentElement.dataset.theme = t === "light" ? "light" : "dark";
} catch (e) {
  document.documentElement.dataset.theme = "dark";
}
