import type { EntryContext, RouterContextProvider } from "react-router";
import { ServerRouter } from "react-router";
import { isbot } from "isbot";
import { renderToReadableStream } from "react-dom/server";

/**
 * How long a streamed response may keep rendering before the abort signal
 * ends it.
 *
 * Kept at this React Router version's default of 5s, deliberately: the
 * slowest secondary read on the public surface is one indexed D1 query
 * (the organization choices or the materialisation pointer), so 5s is
 * several times its expected latency while still bounding a hung stream.
 * The render signal below fires 1s later, giving rejected <Await> boundaries
 * time to flush their error UI before the stream is cut. Raising it would
 * only make a stuck request hold a Worker open longer; lowering it would
 * turn a slow-but-healthy D1 response into a streamed error.
 */
export const streamTimeout = 5_000;

// Early rejections: a deferred query can reject before <Await> attaches its
// handler (or after the stream has been aborted), which Node reports as an
// unhandled rejection and, by default, can kill the process. Log it instead.
// Workers have no Node process event loop; the try/catch keeps a partial
// process shim (nodejs_compat) from turning this into a startup failure.
try {
  if (typeof process !== "undefined" && typeof process.on === "function") {
    process.on("unhandledRejection", (reason: unknown) => {
      if (reason instanceof Error && (reason.name === "AbortError" || reason.name === "TimeoutError")) return;
      console.error("Unhandled rejection while streaming a response", reason);
    });
  }
} catch {
  // No unhandledRejection support in this runtime; the stream abort still bounds the request.
}

export default async function handleRequest(
  request: Request,
  responseStatusCode: number,
  responseHeaders: Headers,
  routerContext: EntryContext,
  _loadContext: RouterContextProvider,
) {
  // https://httpwg.org/specs/rfc9110.html#HEAD
  if (request.method.toUpperCase() === "HEAD") {
    return new Response(null, {
      status: responseStatusCode,
      headers: responseHeaders,
    });
  }

  let shellRendered = false;
  const userAgent = request.headers.get("user-agent");

  const body = await renderToReadableStream(
    <ServerRouter context={routerContext} url={request.url} />,
    {
      signal: AbortSignal.timeout(streamTimeout + 1000),
      onError(error: unknown) {
        responseStatusCode = 500;
        // Log streaming rendering errors from inside the shell. Don't log
        // errors encountered during initial shell rendering since they'll
        // reject and get logged in handleDocumentRequest.
        if (shellRendered) {
          console.error(error);
        }
      },
    },
  );
  shellRendered = true;

  // Ensure requests from bots and SPA Mode renders wait for all content to load before responding
  // https://react.dev/reference/react-dom/server/renderToPipeableStream#waiting-for-all-content-to-load-for-crawlers-and-static-generation
  if ((userAgent && isbot(userAgent)) || routerContext.isSpaMode) {
    await body.allReady;
  }

  responseHeaders.set("Content-Type", "text/html");
  return new Response(body, {
    headers: responseHeaders,
    status: responseStatusCode,
  });
}
