/** The colors a business can choose. Each one has its light and dark values in the tokens of the screen. */
export const BRAND_COLORS = ["navy", "blue", "teal", "green", "wine", "orange", "plum", "graphite"] as const;
export type BrandColor = (typeof BRAND_COLORS)[number];

/** Parts of the program that can be hidden. Hiding one never touches its data. */
export const MODULES = ["stock", "bills", "customers", "cards", "excel", "promos", "expiry", "variants", "print", "orders"] as const;
export type Module = (typeof MODULES)[number];

/** What is not known, like a part from a newer version, is left out. */
export const readModules = (text: string): Module[] => MODULES.filter((one) => text.split(" ").includes(one));
export const readBrandColor = (text: string): BrandColor => BRAND_COLORS.find((one) => one === text) ?? "navy";
