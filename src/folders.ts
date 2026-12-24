// Where plyst keeps its data on this computer, and which cloud folders it can offer for backups.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

// Windows keeps Electron's default folder among the files that follow a person between work
// computers. The data file stays local. A folder given on the command line is left alone.
export function localDataHome(platform: NodeJS.Platform, localAppData: string | undefined, chosen: boolean): string | null {
  return platform === "win32" && localAppData && !chosen ? join(localAppData, "plyst") : null;
}

// Cloud folders found on this computer. Nothing is written into one before the person presses.
export function cloudFolders(platform: NodeJS.Platform, home: string, env: NodeJS.ProcessEnv): { name: string; path: string }[] {
  // Windows can keep the OneDrive folder and its variable after OneDrive is gone, and nothing
  // copies that folder anywhere. So it is offered only where the program is.
  const oneDrive = platform === "win32" && [env.LOCALAPPDATA && join(env.LOCALAPPDATA, "Microsoft"), env.ProgramFiles, env["ProgramFiles(x86)"]]
    .some((root, index) => root && existsSync(join(root, index === 0 ? "OneDrive" : "Microsoft OneDrive", "OneDrive.exe")));
  const places: [string, string | undefined][] = [["OneDrive", oneDrive ? env.OneDrive : undefined]];
  if (platform === "darwin") {
    places.push(["iCloud Drive", join(home, "Library", "Mobile Documents", "com~apple~CloudDocs")]);
    const clouds = join(home, "Library", "CloudStorage");
    for (const name of existsSync(clouds) ? readdirSync(clouds) : []) {
      if (name.startsWith("GoogleDrive-")) places.push(["Google Drive", join(clouds, name, "My Drive")]);
      if (name.startsWith("OneDrive-")) places.push(["OneDrive", join(clouds, name)]);
    }
  } else {
    places.push(["iCloud Drive", join(home, "iCloudDrive")], ["Google Drive", join(home, "Google Drive")], ["Google Drive", "G:\\My Drive"]);
  }
  return places.flatMap(([name, path]) => (path && existsSync(path) ? [{ name, path: join(path, "plyst backups") }] : []));
}
