/**
 * Lets the views share one data load.
 *
 * A page load and every explicit refresh start a new `refreshId`. All reads carrying the same id accept
 * whatever was read from Azure since that id first appeared, in whichever view, and read only the gaps.
 * An interrupted load is therefore continued by the next view instead of being lost or repeated.
 */
export type SharedRead = {
  refreshId: string;
  /** Also accept older data, to show something at once; `freshness.outdated` then tells whether any was used. */
  preview?: boolean;
};
