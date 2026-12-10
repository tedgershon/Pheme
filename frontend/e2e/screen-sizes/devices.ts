// CSS viewport sizes of phones and tablets people use, portrait and landscape.

export interface Device {
  name: string;
  width: number;
  height: number;
}

/** Widths for the page sweep: each common phone and tablet class once. */
export const DEVICE_WIDTHS: readonly Device[] = [
  { name: "iPhone SE (1st gen), small Android", width: 320, height: 568 },
  { name: "Galaxy Z Fold cover screen", width: 344, height: 882 },
  { name: "Galaxy S, common Android", width: 360, height: 780 },
  { name: "iPhone SE (2nd-3rd gen), mini", width: 375, height: 667 },
  { name: "iPhone 12-14", width: 390, height: 844 },
  { name: "iPhone 11, Plus", width: 414, height: 896 },
  { name: "iPhone Pro Max", width: 430, height: 932 },
  { name: "iPhone SE (1st gen) landscape", width: 568, height: 320 },
  { name: "iPhone SE (2nd-3rd gen) landscape", width: 667, height: 375 },
  { name: "iPad mini", width: 744, height: 1133 },
  { name: "iPad (9th gen)", width: 768, height: 1024 },
  { name: "iPad (10th gen), iPad Air", width: 820, height: 1180 },
  { name: "iPad Pro 11-inch", width: 834, height: 1194 },
  { name: "iPhone Pro Max landscape", width: 932, height: 430 },
  { name: "iPad Pro 12.9-inch, iPad landscape", width: 1024, height: 768 },
  { name: "iPad Air landscape", width: 1180, height: 820 },
];

/** Short screens for menus and dialogs: phones held sideways, and the smallest phone. */
export const SHORT_SCREENS: readonly Device[] = [
  { name: "iPhone SE (1st gen)", width: 320, height: 568 },
  { name: "iPhone SE (1st gen) landscape", width: 568, height: 320 },
  { name: "Android landscape", width: 740, height: 360 },
  { name: "iPhone SE (2nd-3rd gen) landscape", width: 667, height: 375 },
  { name: "iPhone 12-14 landscape", width: 844, height: 390 },
  { name: "iPhone Pro Max landscape", width: 932, height: 430 },
];
