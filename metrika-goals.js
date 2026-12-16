document.addEventListener("click", (event) => {
  const target = event.target;
  const link = target instanceof Element ? target.closest("a") : null;
  if (!link || !link.getAttribute("href")?.toLowerCase().startsWith("tel:")) return;
  if (typeof window.ym === "function") {
    window.ym(115147324, "reachGoal", "phone_click");
  }
});
