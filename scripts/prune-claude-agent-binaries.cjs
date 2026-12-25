const { rmSync } = require("node:fs");
const { join } = require("node:path");

const packages = [
  "claude-agent-sdk-linux-x64",
  "claude-agent-sdk-linux-arm64",
  "claude-agent-sdk-linux-x64-musl",
  "claude-agent-sdk-linux-arm64-musl",
  "claude-agent-sdk-darwin-x64",
  "claude-agent-sdk-darwin-arm64",
  "claude-agent-sdk-win32-x64",
  "claude-agent-sdk-win32-arm64",
];

function pruneClaudeAgentBinaries(scope) {
  for (const name of packages) rmSync(join(scope, name), { recursive: true, force: true });
}

if (require.main === module) pruneClaudeAgentBinaries(join(__dirname, "..", "node_modules", "@anthropic-ai"));

module.exports = pruneClaudeAgentBinaries;
