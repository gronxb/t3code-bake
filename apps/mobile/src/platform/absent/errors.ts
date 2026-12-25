export class NotInThisVersionError extends Error {
  override readonly name = "NotInThisVersionError";
  constructor(readonly part: string) {
    super(`${part} is not in this version.`);
  }
}
export const absent =
  (part: string) =>
  async (..._arguments: ReadonlyArray<unknown>): Promise<never> => {
    throw new NotInThisVersionError(part);
  };
export const NO_SUBSCRIPTION = { remove(): void {} };
/** The answer of a permission that nobody can give here, so no screen asks for it again. */
export const DENIED: {
  readonly status: "denied" | "granted" | "undetermined";
  readonly granted: boolean;
  readonly canAskAgain: boolean;
  readonly expires: "never" | number;
} = { status: "denied", granted: false, canAskAgain: false, expires: "never" };
