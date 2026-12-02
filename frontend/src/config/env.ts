/** Browser-side configuration. Only VITE_* variables are available here. */
export const config = {
  apiBaseUrl: (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') || '/api',
} as const
