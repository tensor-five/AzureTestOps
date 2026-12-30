let id = crypto.randomUUID();

/**
 * The refresh all views of this page belong to: one starts with the page load, one with every „Refresh“.
 * Not React state, because reads take the id at the moment they start.
 */
export const pageRefresh = {
  get current(): string { return id; },
  renew(): void { id = crypto.randomUUID(); }
};
