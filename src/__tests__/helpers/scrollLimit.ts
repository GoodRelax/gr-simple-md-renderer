// Why: jsdom keeps any number as the scroll position, while a browser stops at the end.
export function scrollTopUpTo(limit: number): PropertyDescriptor {
  let top = 0;
  return {
    configurable: true,
    get: () => top,
    set: (next: number) => {
      top = Math.min(Math.max(next, 0), limit);
    },
  };
}
