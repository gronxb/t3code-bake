import * as Option from "effect/Option";
import * as Headers from "effect/http/Headers";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as UrlParams from "effect/http/UrlParams";

const HIDDEN = "…";

/** The part of a request's address that every server shares: no host, user info, query or hash. */
export const requestPath = (url: string): string => {
  try {
    return new URL(url).pathname;
  } catch {
    return "/";
  }
};

/** `text` of a failed request to `url` without addresses: URLs, IP addresses and the host's name. */
export const withoutAddresses = (text: string, url: string): string => {
  let shown = text.replace(/\b[a-z][a-z\d+.-]*:\/\/[^\s"'`<>)]+/gi, HIDDEN);
  try {
    const { host, hostname } = new URL(url);
    for (const name of [host, hostname]) if (name !== "") shown = shown.replaceAll(name, HIDDEN);
  } catch {
    // Without a readable address there is no name to look for.
  }
  return shown
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?/g, HIDDEN)
    .replace(/\[?(?:[\da-f]{0,4}:){2,7}[\da-f]{0,4}(?:%[\w.]+)?(?:\](?::\d+)?)?/gi, HIDDEN);
};

const messageOf = (cause: unknown): string =>
  cause instanceof Error && cause.message !== "" ? cause.message : String(cause);

/** The error below Effect's own ones, which repeat the request's method and address. */
export const transportCause = (cause: unknown): unknown =>
  HttpClientError.isHttpClientError(cause) && cause.reason._tag === "TransportError"
    ? (cause.reason.cause ?? cause.reason.description ?? cause.reason._tag)
    : cause;

/** What a failed request to `url` says about its reason, for a text that people and logs see. */
export const causeText = (cause: unknown, url: string): string =>
  withoutAddresses(messageOf(transportCause(cause)), url);

/**
 * The cause that an error for `url` keeps, since a log prints it. Effect's own error holds the
 * whole request, with its address, headers and body, so a transport failure keeps only the method,
 * the path and the reason. Any other error of this app passes unchanged.
 */
export const safeCause = (cause: unknown, url: string): unknown => {
  if (!HttpClientError.isHttpClientError(cause)) return cause;
  const { reason } = cause;
  if (reason._tag !== "TransportError") return new Error(reason._tag);
  return new HttpClientError.HttpClientError({
    reason: new HttpClientError.TransportError({
      request: HttpClientRequest.makeWith(
        reason.request.method,
        requestPath(url),
        UrlParams.empty,
        Option.none(),
        Headers.empty,
        HttpBody.empty,
      ),
      cause: new Error(causeText(cause, url)),
    }),
  });
};

/** A response that did not match, without the values it had: they can be a token. */
export const safeResponseCause = (cause: unknown, url: string): Error => {
  const issue = HttpClientError.isHttpClientError(cause)
    ? (cause.reason.cause ?? cause.reason._tag)
    : cause;
  return new Error(withoutAddresses(messageOf(issue).replace(/, got [^\n]*/g, ""), url));
};
