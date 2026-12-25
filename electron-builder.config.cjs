const { version } = require("./package.json");

// Only the release workflow sets this; every other build is named and labelled a test.
const release = process.env.PLYST_RELEASE === "1";
const mark = release ? "" : "-test";

// Without this, electron-builder leaves a pull request's Mac build unsigned. The switch exists to
// keep certificates away from strangers' changes; the ad hoc signature below uses none.
process.env.CSC_FOR_PULL_REQUEST = "true";

module.exports = {
  appId: "site.applyst.plyst",
  productName: "plyst",
  copyright: "Copyright (C) 2026 Inam Ul Haq",
  directories: { output: "release" },
  files: ["dist/**", "data/**", "package.json"],
  extraMetadata: { plystRelease: release },
  extraResources: ["LICENSE", "NOTICE"],
  win: {
    target: "nsis",
  },
  nsis: {
    // Installs for the signed-in person only, so Windows never asks for an administrator.
    oneClick: true,
    perMachine: false,
    packElevateHelper: false,
    include: "build/installer.nsh",
    artifactName: `plyst-${version}${mark}-windows-\${arch}.\${ext}`,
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
    artifactName: `plyst-${version}${mark}-mac-\${arch}.\${ext}`,
  },
};
