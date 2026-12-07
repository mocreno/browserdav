/**
 * The colours the build writes outside CSS: the web app manifest,
 * `<meta name="theme-color">` (scripts/pwa-plugin.ts) and the icons
 * (`node scripts/icons.ts`). `#rrggbb`, as the icon rasteriser reads them;
 * they are the sRGB values of the theme in src/index.css — keep them in step
 * by hand.
 */
export const appColors = {
  /** The browser's toolbar and the installed app's title bar: `--background`. */
  theme: '#ffffff',
  /** The splash screen behind the icon while the app starts: `--background`. */
  background: '#ffffff',
  /** The icon's tile: `--primary`. */
  iconField: '#171717',
  /** The folder on it: `--primary-foreground`. */
  iconMark: '#fafafa',
}
