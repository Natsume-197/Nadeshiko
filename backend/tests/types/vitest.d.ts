import 'vitest';

declare module 'vitest' {
  interface Matchers<T = any> {
    toEqualUnordered(expected: readonly unknown[]): T;
  }
  interface ProvidedContext {
    /** What the names of the copies of this run start with; the number of the process follows. */
    copies: { database: string; index: string };
  }
}
