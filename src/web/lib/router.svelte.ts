// Tiny pathname router: the Worker serves index.html for every non-API path.

export const route = $state({ path: location.pathname });

export function navigate(path: string, replace = false): void {
  if (replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  route.path = path;
}

addEventListener("popstate", () => {
  route.path = location.pathname;
});
