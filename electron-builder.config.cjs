const { version } = require("./package.json");
const { packages } = require("./package-lock.json");

// The packages plyst imports. The AI libraries also list what their other companies and features
// need, which nothing here loads, so everything else stays out of the installers.
const SHIPPED = [
  "@anthropic-ai/claude-agent-sdk",
  "@earendil-works/pi-ai",
  "@earendil-works/pi-schema",
  "@earendil-works/pi-telemetry",
  "@jitl/quickjs-ffi-types",
  "@jitl/quickjs-singlefile-mjs-release-sync",
  "ajv",
  "fast-deep-equal",
  "fast-uri",
  "hyparquet",
  "json-schema-traverse",
  "openai",
  "partial-json",
  "quickjs-emscripten-core",
  "require-from-string",
];
// By name, because the installer lifts nested packages to the top.
const unused = [...new Set(Object.entries(packages)
  .filter(([path, entry]) => path && !entry.dev)
  .map(([path]) => path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length))
  .filter((name) => !SHIPPED.includes(name)))]
  .map((name) => `!node_modules/${name}/**`);

// Only the release workflow sets this; every other build is named and labelled a test.
const release = process.env.PLYST_RELEASE === "1";
// A release carries no version in its file names: the website links to the newest release by name.
const named = (rest) => (release ? `plyst-${rest}` : `plyst-${version}-test-${rest}`);

// Without this, electron-builder leaves a pull request's Mac build unsigned. The switch exists to
// keep certificates away from strangers' changes; the ad hoc signature below uses none.
process.env.CSC_FOR_PULL_REQUEST = "true";

module.exports = {
  appId: "io.github.inam101001.plyst",
  productName: "plyst",
  copyright: "Copyright (C) 2026 Inam Ul Haq",
  directories: { output: "release" },
  files: ["dist/**", "data/**", "package.json", ...unused],
  extraMetadata: { plystRelease: release },
  extraResources: ["LICENSE", "NOTICE"],
  win: {
    target: "nsis",
  },
  nsis: {
    // Installs for the signed-in person only, so Windows never asks for an administrator.
    oneClick: true,
    perMachine: false,
    // Test versions built on the old id registered their uninstall entry under this GUID. Keeping it lets a
    // new installer replace them in place instead of installing beside them.
    guid: "8e26c0ec-e7fa-5408-8b7a-a748d444fce7",
    packElevateHelper: false,
    include: "build/installer.nsh",
    artifactName: named("windows-\${arch}.\${ext}"),
  },
  mac: {
    target: "dmg",
    category: "public.app-category.productivity",
    // Ad hoc signature: Apple processors start no unsigned program, and plyst uses no Apple account.
    identity: "-",
    hardenedRuntime: false,
    gatekeeperAssess: false,
  },
  dmg: {
    artifactName: named("mac-\${arch}.\${ext}"),
  },
};
