export interface PlayerTheme {
  /** "#rrggbb", or null for our own colour. */
  accentColor: string | null;
  logoUrl: string | null;
}

/** How bright a colour looks, from 0 to 1, as WCAG defines it. */
export function luminance(color: string): number {
  const [red, green, blue] = [1, 3, 5].map((start) => {
    const value = Number.parseInt(color.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

/** Shows the colour and the logo of the library, and keeps text readable whatever the colour. */
export function applyTheme(root: HTMLElement, { accentColor, logoUrl }: PlayerTheme): void {
  if (accentColor) {
    const brightness = luminance(accentColor);
    const { style } = document.documentElement;
    style.setProperty("--accent", accentColor);
    // Black text has the better contrast above this brightness.
    style.setProperty("--on-accent", brightness > 0.179 ? "#000" : "#fff");
    style.setProperty("--accent-text", brightness > 0.2 ? accentColor : "#fff");
  }
  if (logoUrl) {
    const logo = document.createElement("img");
    logo.className = "logo";
    logo.alt = "";
    logo.src = logoUrl;
    // Better no logo than the sign of a broken picture.
    logo.addEventListener("error", () => logo.remove());
    root.append(logo);
  }
}
