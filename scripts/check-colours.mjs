// Fails if a raw colour appears in the front end outside src/web/theme/.
// Components must use theme tokens (var(--…)) so themes can restyle them.
// A line that genuinely needs a fixed colour can end with: /* colour-ok */ or // colour-ok
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = "src/web";
const pattern = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla)\(/;
const problems = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (path !== join(root, "theme")) walk(path);
    } else if (/\.(svelte|css|ts)$/.test(name)) {
      readFileSync(path, "utf8").split("\n").forEach((line, i) => {
        if (pattern.test(line) && !line.includes("colour-ok")) problems.push(`${relative(".", path)}:${i + 1}: ${line.trim()}`);
      });
    }
  }
}

walk(root);
if (problems.length) {
  console.error("Raw colours found; use a theme token from src/web/theme/ instead:\n" + problems.join("\n"));
  process.exit(1);
}
console.log("check-colours: OK");
