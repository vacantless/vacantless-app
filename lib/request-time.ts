// S863: the time of the current server request, for server components.
//
// React's purity lint flags Date.now() written directly in a component body
// because a client component may render more than once. Server components here
// render once per request (every page is dynamic), so reading the clock is
// correct; calling it through this helper says so in one place. Do not use it
// in a client component: read the clock in an effect or an event there.
export function requestNow(): number {
  return Date.now();
}
