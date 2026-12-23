export function offlineRuntimeAssets(publicDir: string, bundleFiles?: readonly string[]): string[];
export function outputWillBeEmptied(options: { emptyOutDir?: boolean | null; root: string; outDir: string }): boolean;
export function pruneCopiedAuthoringLeftovers(options: {
  projectRoot: string;
  publicDir: string;
  directory: string;
  emptiesOutput: boolean;
}): { files: string[]; bytes: number };
export function writeOfflinePrecache(options: {
  root: string;
  directory: string;
  bundleFiles?: readonly string[];
}): { build: string; files: string[] };
