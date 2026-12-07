/**
 * Chrome and the browsers built on it move a large Blob to disk; the others
 * hold it in memory, where a file or an archive over a gigabyte may not fit.
 */
export const isChromium = () => navigator.userAgent.includes('Chrome/')
