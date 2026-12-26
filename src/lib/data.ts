const DATA_URL =
  "https://raw.githubusercontent.com/toasty330x/toasty330x.github.io"
const ATTEMPTS = 4
const RETRY_MS = 1500

export async function loadData<T>(path: string): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`${DATA_URL}/${path}`).catch(() => undefined)
    if (response?.ok) return response.json()
    if (attempt === ATTEMPTS)
      throw new Error(`HTTP ${response?.status ?? "unreachable"}`)
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
  }
}
