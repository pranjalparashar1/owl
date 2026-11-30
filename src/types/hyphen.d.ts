// hyphen ships no types: the one call Spread makes (2.1.2.1)
declare module 'hyphen/en-us' {
  export function hyphenateSync(text: string, options?: { hyphenChar?: string; minWordLength?: number }): string;
}
