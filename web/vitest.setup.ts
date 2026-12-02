import { afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";

// Prevent DOM tests from issuing real HTTP requests when fetch is unstubbed or after vi.unstubAllGlobals().
const offlineFetch: typeof fetch = () =>
  Promise.resolve(new Response(JSON.stringify({}), { status: 404, headers: { "Content-Type": "application/json" } }));
globalThis.fetch = offlineFetch;
if (typeof window !== "undefined") window.fetch = offlineFetch;

// happy-dom has no window.confirm, so tests that spy on it need a base function.
if (typeof window.confirm !== "function") window.confirm = () => true;

afterEach(() => {
  window.history.replaceState(null, "", "/");
});
