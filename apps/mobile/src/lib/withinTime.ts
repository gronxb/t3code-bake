/** `work`, or an error when it has not settled after `limit` milliseconds. */
export function withinTime<Value>(
  work: Promise<Value>,
  limit: number,
  what: string,
): Promise<Value> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${what} did not answer within ${limit} ms.`)),
      limit,
    );
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
