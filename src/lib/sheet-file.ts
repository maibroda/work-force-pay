/** What the browser needs to know about an import file, kept apart from the Excel reader so the browser never has to load it. */
export const SHEET_MAX_BYTES = 2 * 1024 * 1024;
export const isExcelFile = (name: string) => /\.xlsx$/i.test(name.trim()) && name.trim().length > 5;
