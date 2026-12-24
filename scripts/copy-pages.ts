import { copyFileSync } from "node:fs";

// tsc emits only TypeScript, so the window's page is copied beside it.
copyFileSync("src/index.html", "dist/index.html");
