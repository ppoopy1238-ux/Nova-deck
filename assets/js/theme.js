(() => {
  const root = document.documentElement;
  const button = document.getElementById("themeToggle");
  const label = document.getElementById("themeLabel");
  const icon = document.getElementById("themeIcon");
  const saved = localStorage.getItem("novadeck-theme");
  const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  const apply = theme => {
    root.dataset.theme = theme;
    localStorage.setItem("novadeck-theme", theme);
    label.textContent = theme === "dark" ? "Light appearance" : "Dark appearance";
    icon.textContent = theme === "dark" ? "☼" : "◐";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#17191e" : "#f7f8fa");
  };
  apply(saved || (prefersDark ? "dark" : "light"));
  button?.addEventListener("click", () => apply(root.dataset.theme === "dark" ? "light" : "dark"));
})();