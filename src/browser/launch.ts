import { execFile } from "node:child_process";
import { join } from "node:path";

/**
 * Default-browser launcher for the Local Browser Review (the only process launch besides the hardened Git runner).
 *
 * - Launches ONLY a server-generated loopback review URL (`http://127.0.0.1:<port>/review#b=<capability>`) of the
 *   running listener; the complete URL is validated first. No arbitrary URL, command, argument or shell.
 * - Fixed, platform-appropriate launcher with an argument array and `shell: false`:
 *   macOS `/usr/bin/open <url>` · Windows `%SystemRoot%\System32\rundll32.exe url.dll,FileProtocolHandler <url>` ·
 *   Linux and other platforms `xdg-open <url>`.
 * - STARTED means only that the launcher process exited successfully. It does not prove that a browser opened, that
 *   the page rendered or that a human saw it; the review server observes the browser's own connection separately.
 */

export type LaunchStatus = "STARTED" | "FAILED" | "REFUSED";
export interface LaunchResult {
  status: LaunchStatus;
  detail: string;
}
export type BrowserLauncher = (url: string, port: number) => Promise<LaunchResult>;

const REVIEW_URL = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/review#b=[A-Za-z0-9_-]{43}$/;

export function isLaunchableReviewUrl(url: string, port: number): boolean {
  const m = url.match(REVIEW_URL);
  return m !== null && Number(m[1]) === port && port > 0 && port < 65536;
}

export function launcherFor(platform: NodeJS.Platform, systemRoot: string | undefined): { file: string; args: (url: string) => string[] } {
  if (platform === "darwin") return { file: "/usr/bin/open", args: (url) => [url] };
  if (platform === "win32") return { file: join(systemRoot && /^[A-Za-z]:\\/.test(systemRoot) ? systemRoot : "C:\\Windows", "System32", "rundll32.exe"), args: (url) => ["url.dll,FileProtocolHandler", url] };
  return { file: "xdg-open", args: (url) => [url] };
}

export function createBrowserLauncher(options: { platform: NodeJS.Platform; systemRoot: string | undefined; timeoutMs?: number }): BrowserLauncher {
  const launcher = launcherFor(options.platform, options.systemRoot);
  return (url, port) =>
    new Promise((resolve) => {
      if (!isLaunchableReviewUrl(url, port)) {
        resolve({ status: "REFUSED", detail: "not a review URL of this server's loopback listener" });
        return;
      }
      execFile(launcher.file, launcher.args(url), { shell: false, windowsHide: true, timeout: options.timeoutMs ?? 10_000, maxBuffer: 64 * 1024 }, (error) => {
        if (error) resolve({ status: "FAILED", detail: `the default-browser launcher could not be started (${(error as NodeJS.ErrnoException).code ?? "error"})` });
        else resolve({ status: "STARTED", detail: "the default-browser launcher exited successfully (this alone does not prove the page opened)" });
      });
    });
}
