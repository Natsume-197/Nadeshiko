/** macOS reads Control-click as a right-click, so its shortcuts are on Command. */
export function usesCommandKey(): boolean {
  return /Mac/.test(navigator.platform);
}
