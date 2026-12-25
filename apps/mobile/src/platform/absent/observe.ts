/** This port sends no error reports to anybody, so an error goes to the console only. */
export const Observe = {
  configure(_options: object): void {},
  reportError(error: unknown): void {
    console.error(error);
  },
  async dispatchEvents(): Promise<void> {},
};
