// The presentation runs beside normal development, which can use a LAN URL.
// Only the two dedicated local web origins may override the build setting.
export function configuredBackend(
  origin = typeof window === 'undefined' ? undefined : window.location?.origin,
  configured = process.env.EXPO_PUBLIC_API_URL || process.env.EXPO_PUBLIC_MARKET_BACKEND_URL,
) {
  if (origin === 'http://localhost:8181' || origin === 'http://127.0.0.1:8181') {
    return 'http://127.0.0.1:3101';
  }
  return configured;
}
